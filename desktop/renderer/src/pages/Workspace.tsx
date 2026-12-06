import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  FileText,
  FileUp,
  Folder,
  FolderOpen,
  ImagePlus,
  Link2,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import { ClipboardEvent, DragEvent, FormEvent, MouseEvent as ReactMouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { ChapterTreePanel } from "@/components/ChapterTreePanel";
import { MarkdownMath } from "@/components/MarkdownMath";
import {
  MaterialContextMenu,
  ORDERED_CATEGORIES,
  normalizeDisplayCategory,
} from "@/components/MaterialContextMenu";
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

interface BatchUploadProgress {
  total: number;
  current: number;
  currentFilename: string;
  succeeded: number;
  failed: { filename: string; reason: string }[];
}

interface ContextMenuState {
  material: MaterialItem;
  x: number;
  y: number;
}

const zhNaturalCollator = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});

const PANE_WIDTHS_STORAGE_KEY = "exam_prep_workspace_pane_widths_v1";
const DEFAULT_LEFT_PCT = 20;
const DEFAULT_MIDDLE_PCT = 40;
const MIN_LEFT_PX = 200;
const MIN_MIDDLE_PX = 280;
const MIN_RIGHT_PX = 280;

interface PaneWidths {
  leftPct: number;
  middlePct: number;
}

function clampNum(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

function roundPct(value: number): number {
  return Math.round(value * 100) / 100;
}

function loadSavedPaneWidths(): PaneWidths {
  try {
    const raw = localStorage.getItem(PANE_WIDTHS_STORAGE_KEY);
    if (!raw) return { leftPct: DEFAULT_LEFT_PCT, middlePct: DEFAULT_MIDDLE_PCT };
    const parsed = JSON.parse(raw) as Partial<PaneWidths>;
    if (
      typeof parsed?.leftPct === "number" &&
      typeof parsed?.middlePct === "number" &&
      Number.isFinite(parsed.leftPct) &&
      Number.isFinite(parsed.middlePct)
    ) {
      const leftPct = clampNum(parsed.leftPct, 12, 45);
      const middlePct = clampNum(parsed.middlePct, 20, 100 - leftPct - 18);
      const rightPct = 100 - leftPct - middlePct;
      if (rightPct >= 18) {
        return { leftPct: roundPct(leftPct), middlePct: roundPct(middlePct) };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { leftPct: DEFAULT_LEFT_PCT, middlePct: DEFAULT_MIDDLE_PCT };
}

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
  const [previewVersion, setPreviewVersion] = useState<number>(0);
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [task, setTask] = useState<LocalTaskStatus | null>(null);
  const [batchProgress, setBatchProgress] = useState<BatchUploadProgress | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadSectionCollapsed, setUploadSectionCollapsed] = useState(false);
  const [chapterSectionCollapsed, setChapterSectionCollapsed] = useState(false);
  const [materialSectionCollapsed, setMaterialSectionCollapsed] = useState(false);
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MaterialItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [chatMode, setChatMode] = useState<"concept" | "solve_problem">("concept");
  const [query, setQuery] = useState("");
  const [pastedImageBase64, setPastedImageBase64] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [packPreview, setPackPreview] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [paneWidths, setPaneWidths] = useState<PaneWidths>(loadSavedPaneWidths);
  const [activeDivider, setActiveDivider] = useState<"left" | "right" | null>(null);

  const workbenchRef = useRef<HTMLDivElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const uploadQueueRef = useRef<File[]>([]);
  const uploadWorkerRunningRef = useRef<boolean>(false);
  const activeMaterialIdRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(PANE_WIDTHS_STORAGE_KEY, JSON.stringify(paneWidths));
    } catch {
      // ignore storage errors
    }
  }, [paneWidths]);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  useEffect(() => {
    activeMaterialIdRef.current = activeMaterial?.material_id ?? null;
  }, [activeMaterial]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  async function refreshMaterials() {
    try {
      const res = await api.listMaterials(subject.subject_id);
      setMaterials(res.materials);
      const currentId = activeMaterialIdRef.current;
      if (currentId) {
        const updatedActive = res.materials.find((m) => m.material_id === currentId);
        if (updatedActive) {
          setActiveMaterial(updatedActive);
        }
      } else if (res.materials.length > 0) {
        setActiveMaterial(res.materials[0]);
        setPreviewPage(1);
      }
    } catch {
      // ignore
    }
  }

  async function refreshChapters() {
    try {
      const res = await api.listChapters(subject.subject_id);
      setChapters(res.chapters);
    } catch {
      // keep existing chapters if endpoint not mocked in older tests
    }
  }

  useEffect(() => {
    setActiveMaterial(null);
    setPreviewPage(1);
    setPreviewVersion(0);
    setChapters(subject.chapters || []);
    void refreshMaterials();
    void refreshChapters();
  }, [subject.subject_id]);

  const groupedCategories = useMemo(() => {
    const buckets: Record<MaterialCategory, MaterialItem[]> = {
      textbook: [],
      slides: [],
      exam_paper: [],
      examples: [],
      syllabus: [],
      notes: [],
    };
    for (const m of materials) {
      const cat = normalizeDisplayCategory(m.category);
      if (buckets[cat]) {
        buckets[cat].push(m);
      } else {
        buckets.slides.push(m);
      }
    }
    return ORDERED_CATEGORIES.map((meta) => {
      const items = [...buckets[meta.value]].sort((a, b) => zhNaturalCollator.compare(a.filename, b.filename));
      return {
        category: meta.value,
        label: meta.label,
        items,
      };
    }).filter((g) => g.items.length > 0);
  }, [materials]);

  async function pollTaskUntilDone(taskId: string): Promise<LocalTaskStatus | null> {
    for (let i = 0; i < 180; i++) {
      const st = await api.getTaskStatus(taskId);
      setTask(st);
      if (st.status === "done") {
        await refreshMaterials();
        return st;
      }
      if (st.status === "failed") {
        return st;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    return null;
  }

  async function processUploadQueue() {
    if (uploadWorkerRunningRef.current) return;
    uploadWorkerRunningRef.current = true;

    let completed = 0;
    let succeeded = 0;
    const failed: { filename: string; reason: string }[] = [];

    try {
      while (uploadQueueRef.current.length > 0) {
        const file = uploadQueueRef.current.shift()!;
        const currentIndex = completed + 1;
        const total = completed + 1 + uploadQueueRef.current.length;

        setBatchProgress({
          total,
          current: currentIndex,
          currentFilename: file.name,
          succeeded,
          failed: [...failed],
        });

        if (file.size > 50 * 1024 * 1024) {
          failed.push({ filename: file.name, reason: "单文件或压缩包不能超过 50MB" });
          completed += 1;
          continue;
        }

        try {
          const started = await api.uploadMaterial(subject.subject_id, file);
          setTask(started);
          const finalTask = await pollTaskUntilDone(started.task_id);
          if (finalTask?.status === "failed") {
            failed.push({
              filename: file.name,
              reason: finalTask.error?.message || "解析入库失败",
            });
          } else {
            succeeded += 1;
          }
        } catch (err: unknown) {
          failed.push({
            filename: file.name,
            reason: err instanceof ApiClientError ? err.message : "上传失败",
          });
        }
        completed += 1;
      }

      await refreshMaterials();
      if (failed.length > 0) {
        const previewErrs = failed
          .slice(0, 3)
          .map((f) => `${f.filename}（${f.reason}）`)
          .join("；");
        setErrorBanner(
          `批量导入完成：成功 ${succeeded} 个，失败 ${failed.length} 个：${previewErrs}${
            failed.length > 3 ? " 等" : ""
          }`
        );
      }
    } finally {
      uploadWorkerRunningRef.current = false;
      setBatchProgress(null);
    }
  }

  function enqueueFilesUpload(files: File[]) {
    if (offlineMode || files.length === 0) return;
    setErrorBanner(null);
    uploadQueueRef.current.push(...files);
    if (uploadWorkerRunningRef.current) {
      setBatchProgress((prev) =>
        prev
          ? {
              ...prev,
              total: prev.current + uploadQueueRef.current.length,
            }
          : prev
      );
      return;
    }
    void processUploadQueue();
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    if (offlineMode) return;
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) {
      enqueueFilesUpload(files);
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

  function toggleCategoryFolder(cat: MaterialCategory) {
    setCollapsedCategories((prev) => ({
      ...prev,
      [cat]: !prev[cat],
    }));
  }

  function handleOpenPreview(material: MaterialItem, forceReload = false) {
    setActiveMaterial(material);
    setPreviewPage(1);
    if (forceReload) {
      setPreviewVersion((v) => v + 1);
    }
  }

  async function handleOpenRawFile(material: MaterialItem) {
    if (!material.raw_rel_path) {
      setErrorBanner("未记录该资料的原件路径，无法使用系统默认程序打开。");
      return;
    }
    if (!window.desktopBridge?.openMaterialRawFile) {
      setErrorBanner("当前环境不支持调用系统默认程序打开原件（请在桌面端应用中使用）。");
      return;
    }
    try {
      const res = await window.desktopBridge.openMaterialRawFile(material.raw_rel_path);
      if (!res.ok) {
        setErrorBanner(res.error || "无法使用系统默认程序打开原件。");
      }
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : "打开原件失败");
    }
  }

  async function handleCategoryChange(materialId: string, category: MaterialCategory) {
    setErrorBanner(null);
    try {
      const updated = await api.updateMaterial(materialId, { category });
      setMaterials((prev) => prev.map((m) => (m.material_id === materialId ? updated : m)));
      setActiveMaterial((prev) => (prev?.material_id === materialId ? updated : prev));
    } catch (err: unknown) {
      setErrorBanner(err instanceof ApiClientError ? err.message : "修改分类失败");
    }
  }

  async function handleChapterAssign(materialId: string, chapterId: string | null) {
    setErrorBanner(null);
    try {
      const updated = await api.updateMaterial(materialId, { chapter_id: chapterId });
      setMaterials((prev) => prev.map((m) => (m.material_id === materialId ? updated : m)));
      setActiveMaterial((prev) => (prev?.material_id === materialId ? updated : prev));
    } catch (err: unknown) {
      setErrorBanner(err instanceof ApiClientError ? err.message : "挂载章节失败");
    }
  }

  async function handleRegeneratePreview(material: MaterialItem) {
    if (regeneratingId) return;
    setRegeneratingId(material.material_id);
    setErrorBanner(null);
    try {
      const updated = await api.regenerateMaterialPreview(material.material_id);
      setMaterials((prev) => prev.map((m) => (m.material_id === updated.material_id ? updated : m)));
      setActiveMaterial((prev) => (prev?.material_id === updated.material_id ? updated : prev));
      if (activeMaterialIdRef.current === updated.material_id) {
        setPreviewPage(1);
        setPreviewVersion((v) => v + 1);
      }
    } catch (err: unknown) {
      const msg = err instanceof ApiClientError ? err.message : "重新生成预览 PDF 失败";
      setErrorBanner(msg);
      setMaterials((prev) =>
        prev.map((m) =>
          m.material_id === material.material_id
            ? { ...m, status: "preview_failed", preview_error: msg, page_count: 0 }
            : m
        )
      );
      setActiveMaterial((prev) =>
        prev?.material_id === material.material_id
          ? { ...prev, status: "preview_failed", preview_error: msg, page_count: 0 }
          : prev
      );
    } finally {
      setRegeneratingId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleting) return;
    const targetId = deleteTarget.material_id;
    setDeleting(true);
    setErrorBanner(null);
    try {
      await api.deleteMaterial(targetId);
      setMaterials((prev) => prev.filter((m) => m.material_id !== targetId));
      if (activeMaterial?.material_id === targetId) {
        setActiveMaterial(null);
        setPreviewPage(1);
      }
      setDeleteTarget(null);
    } catch (err: unknown) {
      setErrorBanner(err instanceof ApiClientError ? err.message : "删除文件失败");
    } finally {
      setDeleting(false);
    }
  }

  async function handleInduceChapters() {
    setErrorBanner(null);
    try {
      const res = await api.induceChapters(subject.subject_id);
      setChapters(res.chapters);
      await refreshMaterials();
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
  const rightPct = roundPct(Math.max(15, 100 - paneWidths.leftPct - paneWidths.middlePct));

  function getMinPercentages() {
    const containerWidth = workbenchRef.current?.getBoundingClientRect().width || 1200;
    const effectiveWidth = Math.max(containerWidth, 640);
    return {
      containerWidth: effectiveWidth,
      minLeftPct: Math.min(25, (MIN_LEFT_PX / effectiveWidth) * 100),
      minMiddlePct: Math.min(35, (MIN_MIDDLE_PX / effectiveWidth) * 100),
      minRightPct: Math.min(35, (MIN_RIGHT_PX / effectiveWidth) * 100),
    };
  }

  function resetPaneWidths() {
    setPaneWidths({ leftPct: DEFAULT_LEFT_PCT, middlePct: DEFAULT_MIDDLE_PCT });
  }

  function startPaneResize(divider: "left" | "right", e: ReactMouseEvent<HTMLDivElement>) {
    e.preventDefault();
    resizeCleanupRef.current?.();

    const startX = e.clientX;
    const startLeft = paneWidths.leftPct;
    const startMiddle = paneWidths.middlePct;
    const fixedRight = 100 - startLeft - startMiddle;
    const { containerWidth, minLeftPct, minMiddlePct, minRightPct } = getMinPercentages();

    setActiveDivider(divider);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handleMouseMove = (ev: MouseEvent) => {
      const deltaPct = ((ev.clientX - startX) / containerWidth) * 100;
      if (divider === "left") {
        const nextLeft = clampNum(startLeft + deltaPct, minLeftPct, 100 - fixedRight - minMiddlePct);
        const nextMiddle = 100 - fixedRight - nextLeft;
        setPaneWidths({ leftPct: roundPct(nextLeft), middlePct: roundPct(nextMiddle) });
      } else {
        const nextMiddle = clampNum(startMiddle + deltaPct, minMiddlePct, 100 - startLeft - minRightPct);
        setPaneWidths({ leftPct: roundPct(startLeft), middlePct: roundPct(nextMiddle) });
      }
    };

    const cleanup = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", cleanup);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      setActiveDivider(null);
      resizeCleanupRef.current = null;
    };

    resizeCleanupRef.current = cleanup;
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", cleanup);
  }

  function handleDividerKeyDown(divider: "left" | "right", e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Home") {
      e.preventDefault();
      resetPaneWidths();
      return;
    }
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") {
      return;
    }
    e.preventDefault();
    const step = e.key === "ArrowRight" ? 2 : -2;
    const { minLeftPct, minMiddlePct, minRightPct } = getMinPercentages();
    setPaneWidths((prev) => {
      const fixedRight = 100 - prev.leftPct - prev.middlePct;
      if (divider === "left") {
        const nextLeft = clampNum(prev.leftPct + step, minLeftPct, 100 - fixedRight - minMiddlePct);
        return { leftPct: roundPct(nextLeft), middlePct: roundPct(100 - fixedRight - nextLeft) };
      }
      const nextMiddle = clampNum(prev.middlePct + step, minMiddlePct, 100 - prev.leftPct - minRightPct);
      return { leftPct: roundPct(prev.leftPct), middlePct: roundPct(nextMiddle) };
    });
  }

  return (
    <div
      ref={workbenchRef}
      data-testid="workspace-three-pane"
      className="flex h-[calc(100vh-52px)] min-h-0 w-full overflow-hidden"
    >
      {/* Left Column: Materials, Async Batch Upload, Collapsible Category Tree & Chapters */}
      <aside
        data-testid="workspace-pane-left"
        style={{ width: `${paneWidths.leftPct}%` }}
        className="flex min-w-0 shrink-0 flex-col bg-white"
      >
        <div className="border-b border-slate-200 px-3 py-2.5">
          <p className="truncate text-sm font-bold text-slate-900">{subject.name}</p>
          <p className="text-[11px] text-slate-500">本地资料库与章节知识树</p>
        </div>

        <div className="border-b border-slate-200 px-3 py-2">
          <div className="flex items-center justify-between">
            <button
              type="button"
              data-testid="section-toggle-upload"
              aria-expanded={!uploadSectionCollapsed}
              onClick={() => setUploadSectionCollapsed((v) => !v)}
              className="flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-indigo-700"
            >
              {uploadSectionCollapsed ? (
                <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              )}
              <span>导入资料</span>
            </button>
            <span className="text-[10px] text-slate-400">支持多选 / 拖拽 / 链接</span>
          </div>

          {!uploadSectionCollapsed && (
            <div className="mt-2 space-y-2">
              <div
                data-testid="upload-dropzone"
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!offlineMode) setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`rounded-lg border border-dashed p-3 text-center text-xs transition ${
                  offlineMode
                    ? "border-slate-200 bg-slate-50 text-slate-400"
                    : isDragging
                    ? "border-indigo-500 bg-indigo-50 text-indigo-800"
                    : "border-indigo-300 bg-indigo-50/40 text-indigo-700"
                }`}
              >
                <FileUp className="mx-auto mb-1 h-4 w-4" />
                <label className={offlineMode ? "cursor-not-allowed" : "block cursor-pointer font-medium"}>
                  {offlineMode ? "离线模式禁止上传" : "拖拽或点击多选课件 / ≤50MB .zip"}
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.pptx,.ppt,.docx,.doc,.png,.jpg,.jpeg,.zip"
                    disabled={offlineMode}
                    data-testid="upload-material-input"
                    className="hidden"
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      if (files.length > 0) {
                        enqueueFilesUpload(files);
                      }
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

              {batchProgress && (
                <div
                  data-testid="batch-upload-progress"
                  className="rounded-md border border-indigo-200 bg-indigo-50/60 p-2 text-[11px] text-indigo-900"
                >
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span className="truncate">
                      正在导入 {batchProgress.current} / {batchProgress.total}：{batchProgress.currentFilename}
                    </span>
                    <span className="shrink-0">
                      {Math.round((batchProgress.current / Math.max(1, batchProgress.total)) * 100)}%
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-indigo-100">
                    <div
                      className="h-full bg-indigo-600 transition-all"
                      style={{
                        width: `${Math.round((batchProgress.current / Math.max(1, batchProgress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}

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
          )}
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-3">
          {/* Visual Collapsible Chapter Tree Section */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <button
                type="button"
                data-testid="section-toggle-chapters"
                aria-expanded={!chapterSectionCollapsed}
                onClick={() => setChapterSectionCollapsed((v) => !v)}
                className="flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-indigo-700"
              >
                {chapterSectionCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                )}
                <span>章节树（{chapters.length}）</span>
              </button>
              <button
                type="button"
                onClick={() => setChapterSectionCollapsed((v) => !v)}
                className="text-[10px] text-slate-400 hover:text-slate-600"
              >
                {chapterSectionCollapsed ? "展开" : "折叠"}
              </button>
            </div>

            {!chapterSectionCollapsed && (
              <ChapterTreePanel
                subjectName={subject.name}
                chapters={chapters}
                materials={materials}
                activeMaterialId={activeMaterial?.material_id ?? null}
                offlineMode={offlineMode}
                onInduceChapters={() => void handleInduceChapters()}
                onSelectMaterial={handleOpenPreview}
                onContextMenuMaterial={(e, m) => setContextMenu({ material: m, x: e.clientX, y: e.clientY })}
              />
            )}
          </div>

          {/* Collapsible Categorized Materials List Section */}
          <div className="border-t border-slate-100 pt-2">
            <div className="mb-2 flex items-center justify-between gap-1">
              <button
                type="button"
                data-testid="section-toggle-materials"
                aria-expanded={!materialSectionCollapsed}
                onClick={() => setMaterialSectionCollapsed((v) => !v)}
                className="flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-indigo-700"
              >
                {materialSectionCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                )}
                <span>资料列表（{materials.length}）</span>
              </button>
              <div className="flex items-center gap-2">
                {!materialSectionCollapsed && groupedCategories.length > 1 && (
                  <button
                    type="button"
                    data-testid="toggle-all-categories-btn"
                    onClick={() => {
                      const anyExpanded = groupedCategories.some((g) => !collapsedCategories[g.category]);
                      const next: Record<string, boolean> = {};
                      for (const g of groupedCategories) {
                        next[g.category] = anyExpanded;
                      }
                      setCollapsedCategories(next);
                    }}
                    className="text-[10px] text-indigo-600 hover:underline"
                  >
                    {groupedCategories.some((g) => !collapsedCategories[g.category]) ? "全部折叠" : "全部展开"}
                  </button>
                )}
                <span className="text-[10px] text-slate-400">右键管理</span>
              </div>
            </div>

            {!materialSectionCollapsed && (groupedCategories.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 py-5 text-center text-[11px] text-slate-400">
                暂无资料，可拖入 PPT/PDF/Word 文件
              </p>
            ) : (
              <div className="space-y-1.5" data-testid="material-category-tree">
                {groupedCategories.map((group) => {
                  const isCollapsed = Boolean(collapsedCategories[group.category]);
                  return (
                    <div
                      key={group.category}
                      data-testid={`category-folder-${group.category}`}
                      className="rounded-lg border border-slate-100 bg-slate-50/40"
                    >
                      <div
                        onDoubleClick={() => toggleCategoryFolder(group.category)}
                        className="flex select-none items-center gap-1.5 rounded-t-lg px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100/80"
                      >
                        <button
                          type="button"
                          aria-label={`展开或折叠${group.label}`}
                          data-testid={`category-toggle-${group.category}`}
                          onClick={() => toggleCategoryFolder(group.category)}
                          className="rounded p-0.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-700"
                        >
                          {isCollapsed ? (
                            <ChevronRight className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                        {isCollapsed ? (
                          <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                        ) : (
                          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                        )}
                        <span className="truncate">
                          {group.label} ({group.items.length})
                        </span>
                      </div>

                      {!isCollapsed && (
                        <ul className="space-y-1 px-1.5 pb-1.5 pt-0.5">
                          {group.items.map((m) => {
                            const isActive = activeMaterial?.material_id === m.material_id;
                            const isPreviewFailed = m.status === "preview_failed";
                            return (
                              <li
                                key={m.material_id}
                                data-testid={`material-item-${m.material_id}`}
                                onClick={() => handleOpenPreview(m, false)}
                                onDoubleClick={() => handleOpenPreview(m, true)}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  setContextMenu({ material: m, x: e.clientX, y: e.clientY });
                                }}
                                className={`flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-xs transition select-none ${
                                  isActive
                                    ? "border-indigo-300 bg-indigo-50 text-indigo-800 shadow-2xs"
                                    : "border-transparent bg-white text-slate-700 hover:border-slate-200 hover:bg-slate-50"
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <FileText
                                    className={`h-3.5 w-3.5 shrink-0 ${
                                      isPreviewFailed
                                        ? "text-red-500"
                                        : isActive
                                        ? "text-indigo-600"
                                        : "text-slate-400"
                                    }`}
                                  />
                                  <span className="truncate font-medium" title={m.filename}>
                                    {m.filename}
                                  </span>
                                </div>
                                {isPreviewFailed ? (
                                  <span className="shrink-0 rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-medium text-red-600">
                                    预览失败
                                  </span>
                                ) : (
                                  <span className="shrink-0 text-[10px] text-slate-400">{m.page_count} 页</span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </aside>

      {/* Left/Middle Resizable Divider */}
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="调整左栏与中栏宽度"
        title="左右拖拽调整宽度，双击恢复默认比例"
        data-testid="resize-handle-left"
        onMouseDown={(e) => startPaneResize("left", e)}
        onDoubleClick={resetPaneWidths}
        onKeyDown={(e) => handleDividerKeyDown("left", e)}
        className="group relative flex w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-slate-100 transition-colors hover:bg-indigo-100 focus:bg-indigo-100 focus:outline-none"
      >
        <div
          className={`h-full w-px transition-colors ${
            activeDivider === "left" ? "w-0.5 bg-indigo-500" : "bg-slate-200 group-hover:bg-indigo-400"
          }`}
        />
      </div>

      {/* Middle Column: PDF Preview */}
      <section
        data-testid="workspace-pane-middle"
        style={{ width: `${paneWidths.middlePct}%` }}
        className="min-w-0 shrink-0"
      >
        <PdfPreviewPane
          material={activeMaterial}
          targetPage={previewPage}
          previewVersion={previewVersion}
          regenerating={Boolean(activeMaterial && regeneratingId === activeMaterial.material_id)}
          onPageChange={setPreviewPage}
          onRetryConvert={(m) => void handleRegeneratePreview(m)}
          onOpenRawFile={(m) => void handleOpenRawFile(m)}
        />
      </section>

      {/* Middle/Right Resizable Divider */}
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="调整中栏与右栏宽度"
        title="左右拖拽调整宽度，双击恢复默认比例"
        data-testid="resize-handle-right"
        onMouseDown={(e) => startPaneResize("right", e)}
        onDoubleClick={resetPaneWidths}
        onKeyDown={(e) => handleDividerKeyDown("right", e)}
        className="group relative flex w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-slate-100 transition-colors hover:bg-indigo-100 focus:bg-indigo-100 focus:outline-none"
      >
        <div
          className={`h-full w-px transition-colors ${
            activeDivider === "right" ? "w-0.5 bg-indigo-500" : "bg-slate-200 group-hover:bg-indigo-400"
          }`}
        />
      </div>

      {/* Right Column: Tutor Chat + Mode B Prompt Pack */}
      <section
        data-testid="workspace-pane-right"
        style={{ width: `${rightPct}%` }}
        className="flex min-w-0 flex-1 flex-col bg-white"
      >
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
                  : "mr-4 border border-slate-200 bg-slate-50/70 text-slate-800"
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
          <div ref={chatEndRef} />
        </div>

        <form onSubmit={handleSendChat} className="border-t border-slate-200 p-3">
          {errorBanner && (
            <div data-testid="workspace-error-banner" className="mb-2 rounded-md bg-red-50 px-2.5 py-1.5 text-xs text-red-700">
              {errorBanner}
            </div>
          )}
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
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSendChat(e as unknown as FormEvent);
              }
            }}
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

      {contextMenu && (
        <MaterialContextMenu
          material={contextMenu.material}
          chapters={chapters}
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
          onPreview={(m) => handleOpenPreview(m, true)}
          onOpenRaw={(m) => void handleOpenRawFile(m)}
          onChangeCategory={(m, cat) => void handleCategoryChange(m.material_id, cat)}
          onChangeChapter={(m, cid) => void handleChapterAssign(m.material_id, cid)}
          onRegeneratePreview={(m) => void handleRegeneratePreview(m)}
          onRequestDelete={(m) => setDeleteTarget(m)}
        />
      )}

      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="delete-material-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
        >
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600">
                <Trash2 className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-slate-900">确认彻底删除资料？</h3>
                <p className="mt-1 break-all text-xs text-slate-600">
                  将永久删除「<span className="font-semibold text-slate-800">{deleteTarget.filename}</span>
                  」及其本地原件、预览 PDF、向量切片与关联题目，此操作不可恢复。
                </p>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="confirm-delete-material-btn"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? "正在删除..." : "确认删除"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
