import {
  AlertTriangle,
  ArrowUp,
  BookOpenCheck,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  ImagePlus,
  Lightbulb,
  Link2,
  ShieldAlert,
  Sigma,
  Sparkles,
  Trash2,
  UploadCloud,
  WifiOff,
  X,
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
  imageBase64?: string | null;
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

const BADGE_META: Record<
  ChatBadge,
  { label: string; style: string; icon: "local" | "web_verified" | "web_search" | "model" | "unavailable" }
> = {
  local_slides: {
    label: "本校课件",
    style: "bg-sage-50 text-sage-700 border-sage-200",
    icon: "local",
  },
  web_verified_supplement: {
    label: "联网核实补充",
    style: "bg-ochre-50 text-ochre-700 border-ochre-200",
    icon: "web_verified",
  },
  web_search: {
    label: "公开题解",
    style: "bg-plum-50 text-plum-700 border-plum-100",
    icon: "web_search",
  },
  model_derived: {
    label: "模型推演",
    style: "bg-sunken text-ink-600 border-dashed border-ink-300",
    icon: "model",
  },
  web_search_unavailable: {
    label: "供应商不支持联网",
    style: "bg-sunken text-ink-600 border-line-strong",
    icon: "unavailable",
  },
};

const CATEGORY_VISUAL: Record<MaterialCategory, { pill: string; folder: string; icon: string }> = {
  textbook: {
    pill: "bg-sage-50 text-sage-700 border-sage-200",
    folder: "text-sage-600",
    icon: "text-sage-600",
  },
  slides: {
    pill: "bg-clay-50 text-clay-700 border-clay-200",
    folder: "text-clay-500",
    icon: "text-clay-500",
  },
  exam_paper: {
    pill: "bg-cinnabar-50 text-cinnabar-600 border-cinnabar-100",
    folder: "text-cinnabar-500",
    icon: "text-cinnabar-500",
  },
  examples: {
    pill: "bg-ochre-50 text-ochre-700 border-ochre-200",
    folder: "text-ochre-600",
    icon: "text-ochre-600",
  },
  syllabus: {
    pill: "bg-plum-50 text-plum-700 border-plum-100",
    folder: "text-plum-600",
    icon: "text-plum-600",
  },
  notes: {
    pill: "bg-sage-50 text-sage-700 border-sage-200",
    folder: "text-sage-600",
    icon: "text-sage-600",
  },
};

function renderBadgeIcon(kind: "local" | "web_verified" | "web_search" | "model" | "unavailable") {
  switch (kind) {
    case "local":
      return <BookOpenCheck className="h-3 w-3 shrink-0" />;
    case "web_verified":
      return <ShieldAlert className="h-3 w-3 shrink-0" />;
    case "web_search":
      return <Globe className="h-3 w-3 shrink-0" />;
    case "model":
      return <Sparkles className="h-3 w-3 shrink-0" />;
    case "unavailable":
      return <WifiOff className="h-3 w-3 shrink-0" />;
  }
}

export function Workspace({ subject, offlineMode, llmSettings }: WorkspaceProps) {
  const [materials, setMaterials] = useState<MaterialItem[]>([]);
  const [chapters, setChapters] = useState<ChapterItem[]>(subject.chapters || []);
  const [activeMaterial, setActiveMaterial] = useState<MaterialItem | null>(null);
  const [previewPage, setPreviewPage] = useState<number>(1);
  const [previewVersion, setPreviewVersion] = useState<number>(0);
  const [citationJumpKey, setCitationJumpKey] = useState<number>(0);
  const [activeCitationRefId, setActiveCitationRefId] = useState<string | null>(null);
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
    setActiveCitationRefId(source.ref_id);
    setCitationJumpKey((k) => k + 1);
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
    const attachedImage = pastedImageBase64;
    setSending(true);
    setErrorBanner(null);
    setMessages((prev) => [...prev, { id: `u_${Date.now()}`, role: "user", content: text, imageBase64: attachedImage }]);
    setQuery("");
    try {
      const res: ChatResponse = await api.chat(subject.subject_id, {
        mode: chatMode,
        query: text,
        image_base64: attachedImage,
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
      className="flex h-full min-h-0 w-full overflow-hidden bg-canvas"
    >
      {/* Left Column: Materials, Async Batch Upload, Collapsible Category Tree & Chapters */}
      <aside
        data-testid="workspace-pane-left"
        style={{ width: `${paneWidths.leftPct}%` }}
        className="flex min-w-0 shrink-0 flex-col bg-canvas"
      >
        <div className="flex h-12 shrink-0 flex-col justify-center border-b border-line bg-paper/75 px-3.5">
          <p className="truncate font-serif text-[15px] font-semibold leading-tight text-ink-900">
            {subject.name}
          </p>
          <p className="text-2xs text-ink-500">本地资料库与章节知识树</p>
        </div>

        <div className="border-b border-line px-3 py-2.5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              data-testid="section-toggle-upload"
              aria-expanded={!uploadSectionCollapsed}
              onClick={() => setUploadSectionCollapsed((v) => !v)}
              className="flex items-center gap-1 text-xs font-semibold text-ink-700 transition hover:text-clay-700"
            >
              {uploadSectionCollapsed ? (
                <ChevronRight className="h-3.5 w-3.5 text-ink-400" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-ink-400" />
              )}
              <span>导入资料</span>
            </button>
            <span className="text-[10px] text-ink-400">多选 / 拖拽 / 链接</span>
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
                className={`rounded-lg border-[1.5px] border-dashed p-3 text-center text-xs transition ${
                  offlineMode
                    ? "border-line bg-sunken/60 text-ink-400"
                    : isDragging
                    ? "border-clay-400 bg-clay-50 text-clay-700"
                    : "border-line-strong bg-paper/70 text-ink-600 hover:border-clay-300 hover:bg-clay-50/40"
                }`}
              >
                <UploadCloud className={`mx-auto mb-1 h-5 w-5 ${offlineMode ? "text-ink-300" : "text-clay-400"}`} />
                <label className={offlineMode ? "cursor-not-allowed" : "block cursor-pointer font-medium text-ink-700"}>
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
                  <Link2 className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-ink-400" />
                  <input
                    type="url"
                    disabled={offlineMode}
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="导入公开 HTTP(S) 链接"
                    className="input !h-8 !pl-7 !pr-2 !text-xs disabled:bg-sunken"
                  />
                </div>
                <button
                  type="submit"
                  disabled={offlineMode || !urlInput.trim()}
                  className="btn-secondary btn-sm !h-8 !px-2.5 !text-xs"
                >
                  导入
                </button>
              </form>

              {batchProgress && (
                <div
                  data-testid="batch-upload-progress"
                  className="card p-2.5 text-[11px] text-ink-800"
                >
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span className="truncate">
                      正在导入 {batchProgress.current} / {batchProgress.total}：{batchProgress.currentFilename}
                    </span>
                    <span className="shrink-0 font-mono text-clay-700">
                      {Math.round((batchProgress.current / Math.max(1, batchProgress.total)) * 100)}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-sunken">
                    <div
                      className="h-full bg-clay-400 transition-[width] duration-300"
                      style={{
                        width: `${Math.round((batchProgress.current / Math.max(1, batchProgress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {task && (
                <div data-testid="async-task-progress" className="card p-2.5 text-[11px]">
                  <div className="flex justify-between font-medium text-ink-700">
                    <span className="text-ink-600">阶段：{task.stage}</span>
                    <span className="font-mono tabular-nums text-ink-600">{task.progress_pct}%</span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-sunken">
                    <div
                      className={`h-full transition-[width] duration-300 ${
                        task.status === "failed"
                          ? "bg-cinnabar-500"
                          : task.status === "done"
                          ? "bg-sage-500"
                          : "bg-clay-400"
                      }`}
                      style={{ width: `${task.progress_pct}%` }}
                    />
                  </div>
                  {task.error && <p className="mt-1 text-cinnabar-600">{task.error.message}</p>}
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
                className="flex items-center gap-1 text-xs font-semibold text-ink-700 transition hover:text-clay-700"
              >
                {chapterSectionCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5 text-ink-400" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-ink-400" />
                )}
                <span>章节树（{chapters.length}）</span>
              </button>
              <button
                type="button"
                onClick={() => setChapterSectionCollapsed((v) => !v)}
                className="text-[10px] text-ink-400 transition hover:text-ink-700"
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
          <div className="border-t border-line pt-2.5">
            <div className="mb-2 flex items-center justify-between gap-1">
              <button
                type="button"
                data-testid="section-toggle-materials"
                aria-expanded={!materialSectionCollapsed}
                onClick={() => setMaterialSectionCollapsed((v) => !v)}
                className="flex items-center gap-1 text-xs font-semibold text-ink-700 transition hover:text-clay-700"
              >
                {materialSectionCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5 text-ink-400" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-ink-400" />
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
                    className="text-[10px] font-medium text-clay-600 hover:underline"
                  >
                    {groupedCategories.some((g) => !collapsedCategories[g.category]) ? "全部折叠" : "全部展开"}
                  </button>
                )}
                <span className="text-[10px] text-ink-400">右键管理</span>
              </div>
            </div>

            {!materialSectionCollapsed && (groupedCategories.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line-strong bg-paper/60 py-5 text-center text-[11px] text-ink-400">
                暂无资料，可拖入 PPT/PDF/Word 文件
              </p>
            ) : (
              <div className="space-y-2" data-testid="material-category-tree">
                {groupedCategories.map((group) => {
                  const isCollapsed = Boolean(collapsedCategories[group.category]);
                  const visual = CATEGORY_VISUAL[group.category] ?? CATEGORY_VISUAL.slides;
                  return (
                    <div
                      key={group.category}
                      data-testid={`category-folder-${group.category}`}
                      className="rounded-lg border border-line bg-paper/75"
                    >
                      <div
                        onDoubleClick={() => toggleCategoryFolder(group.category)}
                        className="flex select-none items-center justify-between gap-1.5 rounded-t-lg px-2 py-1.5 text-xs font-semibold text-ink-800 transition hover:bg-sunken/70"
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <button
                            type="button"
                            aria-label={`展开或折叠${group.label}`}
                            data-testid={`category-toggle-${group.category}`}
                            onClick={() => toggleCategoryFolder(group.category)}
                            className="rounded p-0.5 text-ink-400 transition hover:bg-sunken hover:text-ink-800"
                          >
                            {isCollapsed ? (
                              <ChevronRight className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                          {isCollapsed ? (
                            <Folder className={`h-3.5 w-3.5 shrink-0 ${visual.folder}`} />
                          ) : (
                            <FolderOpen className={`h-3.5 w-3.5 shrink-0 ${visual.folder}`} />
                          )}
                          <span className="truncate">
                            {group.label} ({group.items.length})
                          </span>
                        </div>
                        <span className={`pill !h-5 !px-1.5 text-[10px] ${visual.pill}`}>
                          {group.label}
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
                                className={`flex cursor-pointer select-none items-center justify-between gap-2 rounded border px-2 py-1.5 text-xs transition ${
                                  isActive
                                    ? "border-clay-300 border-l-2 border-l-clay-500 bg-raised font-medium text-ink-900 shadow-card"
                                    : "border-transparent bg-transparent text-ink-700 hover:border-line-soft hover:bg-sunken/70 hover:text-ink-900"
                                }`}
                              >
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <FileText
                                    className={`h-3.5 w-3.5 shrink-0 ${
                                      isPreviewFailed
                                        ? "text-cinnabar-500"
                                        : isActive
                                        ? "text-clay-600"
                                        : visual.icon
                                    }`}
                                  />
                                  <span className="truncate font-medium" title={m.filename}>
                                    {m.filename}
                                  </span>
                                </div>
                                {isPreviewFailed ? (
                                  <span className="shrink-0 rounded-full border border-cinnabar-100 bg-cinnabar-50 px-1.5 py-0.5 text-[10px] font-medium text-cinnabar-600">
                                    预览失败
                                  </span>
                                ) : (
                                  <span className="shrink-0 font-mono text-[10px] tabular-nums text-ink-400">
                                    {m.page_count} 页
                                  </span>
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
        className="group relative flex w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-canvas transition-colors hover:bg-clay-100/70 focus:bg-clay-100/70 focus:outline-none"
      >
        <div
          className={`h-full transition-colors ${
            activeDivider === "left"
              ? "w-0.5 bg-clay-500"
              : "w-px bg-line group-hover:w-0.5 group-hover:bg-clay-400"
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
          citationJumpKey={citationJumpKey}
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
        className="group relative flex w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-canvas transition-colors hover:bg-clay-100/70 focus:bg-clay-100/70 focus:outline-none"
      >
        <div
          className={`h-full transition-colors ${
            activeDivider === "right"
              ? "w-0.5 bg-clay-500"
              : "w-px bg-line group-hover:w-0.5 group-hover:bg-clay-400"
          }`}
        />
      </div>

      {/* Right Column: Tutor Chat + Mode B Prompt Pack */}
      <section
        data-testid="workspace-pane-right"
        style={{ width: `${rightPct}%` }}
        className="flex min-w-0 flex-1 flex-col bg-paper"
      >
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line bg-paper px-4">
          <div className="seg">
            <button
              type="button"
              onClick={() => setChatMode("concept")}
              className={`seg-item flex !h-7 items-center gap-1.5 !px-3 text-xs ${
                chatMode === "concept" ? "seg-item-on" : ""
              }`}
            >
              <Lightbulb className="h-3.5 w-3.5 text-clay-500" />
              问概念
            </button>
            <button
              type="button"
              onClick={() => setChatMode("solve_problem")}
              className={`seg-item flex !h-7 items-center gap-1.5 !px-3 text-xs ${
                chatMode === "solve_problem" ? "seg-item-on" : ""
              }`}
            >
              <Sigma className="h-3.5 w-3.5 text-clay-500" />
              解题目
            </button>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-2xs text-ink-500">
              {chatMode === "concept" ? "严格本校口径 · 未命中强制联网核实" : "查本校 → 静默搜题 → 定理推演"}
            </span>
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  setActiveCitationRefId(null);
                }}
                className="btn-ghost btn-sm !h-7 !px-2 !text-2xs"
              >
                清空
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {messages.length === 0 && (
            <div className="card bg-raised/75 p-5 text-xs leading-relaxed text-ink-600">
              <div className="mb-2 flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-clay-50 text-clay-600">
                  <Sparkles className="h-3.5 w-3.5" />
                </span>
                <span className="font-serif text-[16px] font-semibold text-ink-900">本校助教工作台</span>
              </div>
              <p className="leading-relaxed text-ink-600">
                支持直接粘贴题目截图、KaTeX 公式渲染与结构化 <span className="cite !mx-0.5">[S1]</span> 页码跳转。未配置 API Key 时，可点击下方「一键复制打包提示词（模式 B）」零门槛使用。
              </p>
            </div>
          )}

          {messages.map((msg) =>
            msg.role === "user" ? (
              <div
                key={msg.id}
                className="ml-auto max-w-[85%] rounded-lg rounded-br-sm border border-clay-200/80 bg-clay-50 px-3.5 py-2.5 text-[14px] leading-relaxed text-ink-900 shadow-card"
              >
                {msg.imageBase64 && (
                  <img
                    src={msg.imageBase64}
                    alt="已附加题目截图"
                    className="mb-2 max-h-40 rounded-md border border-line object-contain"
                  />
                )}
                <p className="whitespace-pre-wrap">{msg.content}</p>
              </div>
            ) : (
              <div key={msg.id} className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-ink-900 text-paper shadow-card">
                    <Sparkles className="h-3.5 w-3.5" />
                  </span>
                  {msg.badge && (
                    <span className={`pill ${BADGE_META[msg.badge].style}`}>
                      {renderBadgeIcon(BADGE_META[msg.badge].icon)}
                      {BADGE_META[msg.badge].label}
                    </span>
                  )}
                </div>

                <div className="space-y-3 pl-8">
                  {msg.warningBanner && (
                    <div className="flex items-start gap-2 rounded-md border border-ochre-200 bg-ochre-50 px-3 py-2 text-[13px] leading-relaxed text-ochre-700">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-ochre-500" />
                      <span>{msg.warningBanner}</span>
                    </div>
                  )}

                  <MarkdownMath
                    content={msg.content}
                    sources={msg.sources || []}
                    activeRefId={activeCitationRefId}
                    onCitationClick={handleCitationJump}
                  />

                  {msg.sources && msg.sources.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line-soft pt-3">
                      {msg.sources.map((src) => {
                        const active = activeCitationRefId === src.ref_id;
                        return (
                          <button
                            key={`${msg.id}-${src.ref_id}-${src.chunk_id}`}
                            type="button"
                            data-testid={`source-strip-${src.ref_id}`}
                            title={src.snippet || `${src.filename} 第 ${src.preview_page_no} 页`}
                            onClick={() => handleCitationJump(src)}
                            className={`inline-flex h-7 items-center gap-1.5 rounded-full border pl-1 pr-2.5 text-xs transition ${
                              active
                                ? "border-clay-400 bg-clay-50 text-clay-800 shadow-card"
                                : "border-line bg-raised text-ink-700 hover:border-clay-300 hover:bg-clay-50"
                            }`}
                          >
                            <span className={`cite !mx-0 ${active ? "cite-active" : ""}`}>
                              {src.ref_id}
                            </span>
                            <span className="max-w-[180px] truncate">
                              {src.filename} · p.{src.preview_page_no}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {msg.webSources && msg.webSources.length > 0 && (
                    <div className="rounded-md border border-ochre-200/80 bg-ochre-50/50 px-3 py-2.5">
                      <p className="mb-1.5 text-[11px] font-semibold text-ochre-700">联网核实来源：</p>
                      <ul className="space-y-1 text-xs">
                        {msg.webSources.map((w, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-clay-500" />
                            <a
                              href={w.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-clay-600 underline decoration-clay-200 underline-offset-2 transition hover:text-clay-700 hover:decoration-clay-500"
                            >
                              {w.title || w.url}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            )
          )}

          {sending && (
            <div className="flex items-center gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-ink-900 text-paper">
                <Sparkles className="h-3.5 w-3.5" />
              </span>
              <div className="flex items-center gap-1.5 py-1">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-clay-300" />
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-clay-400 [animation-delay:150ms]" />
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-clay-300 [animation-delay:300ms]" />
                <span className="ml-1 text-xs text-ink-400">正在检索课件并整理回答...</span>
              </div>
            </div>
          )}

          {packPreview && (
            <div data-testid="prompt-pack-preview" className="card border-clay-200 bg-clay-50/50 p-3.5 text-xs">
              <div className="mb-2 flex items-center justify-between font-semibold text-clay-800">
                <span>模式 B 打包提示词（已尝试复制到剪贴板）</span>
                <button
                  type="button"
                  onClick={() => setPackPreview(null)}
                  className="text-clay-600 underline decoration-clay-200 underline-offset-2 hover:text-clay-800"
                >
                  关闭
                </button>
              </div>
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap rounded border border-line bg-raised p-2.5 font-mono text-[11px] leading-relaxed text-ink-700">
                {packPreview}
              </pre>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        <form onSubmit={handleSendChat} className="shrink-0 p-3 pt-0">
          {errorBanner && (
            <div
              data-testid="workspace-error-banner"
              className="mb-2 rounded-md border border-cinnabar-200 bg-cinnabar-50 px-3 py-1.5 text-xs text-cinnabar-700"
            >
              {errorBanner}
            </div>
          )}

          <div className="rounded-lg border border-line-strong bg-raised p-2.5 shadow-lift transition focus-within:border-clay-400 focus-within:shadow-focus">
            {pastedImageBase64 && (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-md border border-line bg-canvas/70 px-2.5 py-1.5 text-xs text-ink-700">
                <div className="flex items-center gap-2">
                  <img
                    src={pastedImageBase64}
                    alt="待发送题目截图"
                    className="h-11 w-11 rounded border border-line object-cover"
                  />
                  <span>已附加截图/题目照片</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPastedImageBase64(null)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-cinnabar-600 transition hover:bg-cinnabar-50"
                >
                  <X className="h-3.5 w-3.5" />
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
              className="w-full resize-none bg-transparent px-1 py-0.5 text-sm leading-6 text-ink-900 placeholder:text-ink-400 focus:outline-none"
            />

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <label className="btn-ghost btn-sm !h-7 cursor-pointer !px-2 !text-xs">
                  <ImagePlus className="h-3.5 w-3.5 text-ink-500" />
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
                  className={`inline-flex h-7 items-center gap-1 rounded border px-2.5 text-xs font-medium transition ${
                    llmSettings?.has_api_key === false
                      ? "border-clay-200 bg-clay-50 text-clay-700 hover:bg-clay-100/80"
                      : "border-line bg-paper text-ink-700 hover:border-clay-300 hover:bg-clay-50/50 hover:text-clay-700"
                  }`}
                >
                  <ClipboardCopy className="h-3.5 w-3.5" />
                  一键复制打包提示词（模式 B）
                </button>
              </div>
              <button
                type="submit"
                data-testid="chat-send-btn"
                disabled={!canOnlineChat || sending || !query.trim()}
                className="btn-primary btn-sm !h-8 !px-3.5 !text-xs"
              >
                <ArrowUp className="h-3.5 w-3.5" />
                {sending ? "思考中..." : "发送"}
              </button>
            </div>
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-sm overflow-hidden rounded-xl border border-line bg-paper shadow-float">
            <div className="p-5">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-cinnabar-50 text-cinnabar-600">
                  <Trash2 className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="font-serif text-[17px] font-semibold text-ink-900">确认彻底删除资料？</h3>
                  <p className="mt-1.5 break-all text-xs leading-relaxed text-ink-600">
                    将永久删除「<span className="font-semibold text-ink-900">{deleteTarget.filename}</span>
                    」及其本地原件、预览 PDF、向量切片与关联题目，此操作不可恢复。
                  </p>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-line-soft bg-canvas/40 px-5 py-3.5">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="btn-secondary btn-sm !text-xs"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="confirm-delete-material-btn"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="btn-danger btn-sm !text-xs"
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
