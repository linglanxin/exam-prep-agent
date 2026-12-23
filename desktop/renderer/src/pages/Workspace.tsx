import {selectionPage} from "@/components/ContinuousPdf";
import {useStudyDialog} from "@/components/studyDialog";
import {historyFor, TutorControls, useTutorControls, type ReadingScope, type Message} from "@/components/TutorControls";
import {streamChat} from "@/lib/api";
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
  Lightbulb,
  Link2,
  ShieldAlert,
  Sigma,
  Sparkles,
  Trash2,
  UploadCloud,
  WifiOff,
} from "lucide-react";
import { ClipboardEvent, DragEvent, FormEvent, MouseEvent as ReactMouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { NoteDesk, useNotes } from "@/components/NoteDesk";
import { ReadingTabs } from "@/components/ReadingTabs";
import { hydrateReading, persistReading, readPreference, lastPage, position, readerKey, recentIds, savePreference, type Position } from "@/lib/reading";
import { LibraryTools } from "@/components/LibraryTools";
import { ChapterTreePanel } from "@/components/ChapterTreePanel";
import { MarkdownMath } from "@/components/MarkdownMath";
import {
  MaterialContextMenu,
  ORDERED_CATEGORIES,
} from "@/components/MaterialContextMenu";
import { MarkdownPreviewPane } from "@/components/MarkdownPreviewPane";
import {Relations} from "@/components/Relations";
import {FolderReview} from "@/components/FolderReview";
import { ACCEPT_MATERIALS, droppedFiles, isMarkdown, prepareFiles, type ImportFile } from "@/lib/materialFiles";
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
  onRelated?:(sub:SubjectItem,hit:import("@/lib/types").LibraryHit)=>void;
  readerId?: string;
  initialJump?: { material_id: string; preview_page_no: number; revision_id?: string };
  onJumpHandled?: () => void;
  subject: SubjectItem;
  offlineMode: boolean;
  llmSettings: LLMSettings | null;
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
    label: "未完成联网核实",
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

export function Workspace({ subject, offlineMode, llmSettings, initialJump, onJumpHandled, readerId, onRelated }: WorkspaceProps) {
  const studyDialog = useStudyDialog();
  const localReadOnly = offlineMode && !readerId;
  const scope = "reading:" + JSON.stringify([readerId, subject.subject_id]);
  const [sideId, setSideId] = useState("");
  const [sidePage, setSidePage] = useState(1);
  const loadedReading = useRef(false);
  const readerUnavailable = useRef(false);
  const [history, setHistory] = useState<Position[]>([]);
  const [focus, setFocus] = useState(false);
  const [folder, setFolder] = useState("*");
  const [starred, setStarred] = useState(false);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState<{ entry: ImportFile; reason: string; mid?: string }[]>([]);
  const [materials, setMaterials] = useState<MaterialItem[]>([]);
  const [chapters, setChapters] = useState<ChapterItem[]>(subject.chapters || []);
  const [activeMaterial, setActiveMaterial] = useState<MaterialItem | null>(null);
  const [previewPage, setPreviewPage] = useState<number>(1);
  useEffect(()=>{
    const call=window.desktopBridge?.studyBridge;
    if(!call) return;
    void call("position",activeMaterial?.revision_id && !offlineMode ? {
      material_id:activeMaterial.material_id,revision_id:activeMaterial.revision_id,page:previewPage
    }:null);
    return ()=>{void call("position",null);};
  },[activeMaterial,previewPage,offlineMode]);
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
  const [codexReady,setCodexReady]=useState(false);
  const [useCodex,setUseCodex]=useState(false);
  useEffect(()=>{
    let active=true;
    if(offlineMode) {setCodexReady(false);return;}
    void window.desktopBridge?.studyBridge?.("client-ready").then(ready=>{
      if(active)setCodexReady(ready===true);
    }).catch(()=>setCodexReady(false));
    return ()=>{active=false;};
  },[offlineMode]);
  const apiTutor=useTutorControls(scope+":sessions:"+(llmSettings?.source_id || llmSettings?.provider || "unknown"),
    activeMaterial,previewPage,materials,selected,readerId,subject.subject_id);
  const codexTutor=useTutorControls(scope+":sessions:codex-cli",activeMaterial,previewPage,materials,selected,readerId,subject.subject_id);
  const tutor=useCodex?codexTutor:apiTutor;
  const {setMessages}=tutor;
  const messages=tutor.current.messages;
  const [follow,setFollow]=useState<{id:string;question:string;scope:ReadingScope}>();
  const requestScope=follow?.scope ?? tutor.reading;
  const [partial,setPartial]=useState("");
  const [sending, setSending] = useState(false);
  const [packPreview, setPackPreview] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [paneWidths, setPaneWidths] = useState<PaneWidths>(loadSavedPaneWidths);
  const [activeDivider, setActiveDivider] = useState<"left" | "right" | null>(null);

  const workbenchRef = useRef<HTMLDivElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const uploadQueueRef = useRef<ImportFile[]>([]);
  const skippedRef = useRef(0);
  const [importSummary, setImportSummary] = useState("");
  const queryInput = useRef<HTMLTextAreaElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const uploadWorkerRunningRef = useRef<boolean>(false);
  const activeMaterialIdRef = useRef<string | null>(null);
  const revisionRef = useRef<string | undefined>(undefined);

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
    revisionRef.current = activeMaterial?.revision_id;
  }, [activeMaterial]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [partial,messages.length,packPreview]);

  useEffect(() => {
    if (!activeMaterial || activeMaterial.status !== "ready") return;
    const id = activeMaterial.material_id;
    const key = readerKey(scope, activeMaterial);
    savePreference(key + ":page", previewPage);
    if (!localReadOnly && !readerUnavailable.current) persistReading(readerId,activeMaterial,{page:previewPage,bookmarks:readPreference(key + ":bookmarks",[])},
      () => setErrorBanner("阅读进度仅保存在本机缓存，未写入资料库。"));
    savePreference(scope + ":recent", [id, ...recentIds(scope).filter(old => old !== id)].slice(0, 30));
  }, [activeMaterial, previewPage, scope]);

  useEffect(() => {
    if (!focus) return;
    function leave(e: KeyboardEvent) { if (e.key === "Escape") setFocus(false); }
    window.addEventListener("keydown", leave);
    return () => window.removeEventListener("keydown", leave);
  }, [focus]);

  async function refreshMaterials() {
    try {
      const res = await api.listMaterials(subject.subject_id);
      if (readerId && !loadedReading.current && res.materials.some(m => m.revision_id)) {
        try { await hydrateReading(scope, readerId, subject.subject_id, res.materials); }
        catch { readerUnavailable.current = true; setErrorBanner("未能读取资料库阅读进度，本次仅使用本机缓存。"); }
        loadedReading.current = true;
      }
      setMaterials(res.materials);
      const currentId = activeMaterialIdRef.current;
      if (currentId) {
        const updatedActive = res.materials.find((m) => m.material_id === currentId);
        if (updatedActive) {
          setActiveMaterial(updatedActive);
          const changedVersion = updatedActive.revision_id !== revisionRef.current;
          setPreviewPage(page => changedVersion ? lastPage(scope, updatedActive)
            : position(updatedActive, page).page);
        }
      } else if (initialJump && !res.materials.some(m => m.material_id === initialJump.material_id && (!initialJump.revision_id || m.revision_id === initialJump.revision_id))) {
        setErrorBanner("引用资料已移除或版本已变化，请检查回收站或原版本。");
        onJumpHandled?.();
      } else if (res.materials.length > 0) {
        const hit = res.materials.find(m => m.material_id === initialJump?.material_id);
        const recent = recentIds(scope).map(id => res.materials.find(m => m.material_id === id)).find(Boolean);
        const chosen = hit || recent || res.materials[0];
        if (hit && recent) setHistory([position(recent, lastPage(scope, recent))]);
        setActiveMaterial(chosen);
        setPreviewPage(hit ? position(hit, initialJump!.preview_page_no).page : lastPage(scope, chosen));
        if (initialJump) onJumpHandled?.();
      }
    } catch {
      setErrorBanner("无法刷新资料列表，请重新打开课程。");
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

  const batchPercent = batchProgress
    ? Math.round(100 * (batchProgress.current - 1 + (task?.progress_pct ?? 0) / 100) / batchProgress.total)
    : 0;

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
      if (starred && !m.favorite) continue;
      if (folder !== "*" && folder !== (m.folder || "") && !(folder && m.folder?.startsWith(folder + "/"))) continue;
      if (![m.filename, m.display_name, ...(m.tags || [])].some(t => t?.toLowerCase().includes(filter.trim().toLowerCase()))) continue;
      const cat = m.category;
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
  }, [materials, folder, filter, starred]);

  async function pollTaskUntilDone(taskId: string): Promise<LocalTaskStatus | null> {
    for (let i = 0; i < 180; i++) {
      const st = await api.getTaskStatus(taskId);
      setTask(st);
      if (st.status === "done" || st.status === "failed") {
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
        const entry = uploadQueueRef.current.shift()!;
        const { file, relativePath } = entry;
        const filename = relativePath || file.name;
        const failureCount = failed.length;
        const currentIndex = completed + 1;
        const total = completed + 1 + uploadQueueRef.current.length;

        setTask(null);
        setBatchProgress({
          total,
          current: currentIndex,
          currentFilename: filename,
          succeeded,
          failed: [...failed],
        });

        if (file.size > 50 * 1024 * 1024) {
          failed.push({ filename, reason: "单文件或压缩包不能超过 50MB" });
          completed += 1;
          continue;
        }

        let readingScan=!!entry.scanId;
        try {
          const bytes=entry.scanId?await window.desktopBridge?.scanFolder?.("read",entry.scanId):undefined;
          if(entry.scanId && !(bytes instanceof Uint8Array)) throw Error("请重新扫描");
          readingScan=false;
          const upload=bytes instanceof Uint8Array?new File([new Uint8Array(bytes)],file.name):file;
          const started = await api.uploadMaterial(subject.subject_id, upload, undefined, undefined, relativePath, entry.copy, entry.replace, offlineMode);
          setTask(started);
          const finalTask = await pollTaskUntilDone(started.task_id);
          if (!finalTask) {
            failed.push({ filename, reason: "等待超时，请稍后查看资料库" });
          } else if (finalTask.status === "failed") {
            failed.push({
              filename,
              reason: finalTask.error?.message || "解析入库失败",
            });
          } else if (finalTask.stage === "duplicate") {
            skippedRef.current += 1;
          } else if (["matching_content", "changed"].includes(finalTask.stage)) {
            const reason = finalTask.stage === "changed" ? "同路径内容已变" : "已有相同内容";
            setPending(prev => [...prev, { entry, reason, mid: finalTask.material_ids?.[0] }]);
          } else {
            succeeded += 1;
          }
        } catch (err: unknown) {
          if(readingScan){
            failed.push({filename,reason:"文件已变化或扫描已过期，请重新扫描"});
            completed++;
            continue;
          }
          failed.push({
            filename,
            reason: err instanceof ApiClientError ? err.message : "上传失败",
          });
        }
        if (failed.length > failureCount) {
          setPending(prev => [...prev, { entry, reason: "导入失败" }]);
        }
        completed += 1;
      }

      setImportSummary(`已导入 ${succeeded} 个文件` + (skippedRef.current ? `，跳过 ${skippedRef.current} 个` : ""));
      skippedRef.current = 0;
      void refreshChapters();
      void refreshMaterials();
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

  function enqueueFilesUpload(entries: ImportFile[]) {
    if (localReadOnly) return;
    const eligible = offlineMode ? entries.filter(e=>/\.(pdf|md|markdown|zip)$/i.test(e.file.name)) : entries;
    const { usable: files, skipped } = prepareFiles(eligible);
    if (!files.length) {
      setImportSummary("没有可导入的资料，请检查文件格式");
      return;
    }
    setUploadSectionCollapsed(false);
    setImportSummary("");
    setTask(null);
    skippedRef.current += skipped + entries.length - eligible.length;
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

  function handleSelection(e: React.ChangeEvent<HTMLInputElement>) {
    const entries = Array.from(e.target.files || [], (file) => ({
      file, relativePath: file.webkitRelativePath || undefined,
    }));
    e.target.value = "";
    if (entries.length) enqueueFilesUpload(entries);
  }

  async function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    if (localReadOnly) return;
    try {
      enqueueFilesUpload(await droppedFiles(e.dataTransfer));
    } catch {
      setErrorBanner("无法读取拖入的文件夹，请用「导入文件夹」重新选择。");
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
      const result = await pollTaskUntilDone(started.task_id);
      if (!result) setErrorBanner("等待超时，请稍后查看资料库");
      await refreshMaterials();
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

  function openAt(material: MaterialItem, requested?: number, remember = true) {
    const page = requested === undefined ? lastPage(scope, material) : position(material, requested).page;
    if (remember && activeMaterial && (material.material_id !== activeMaterial.material_id || page !== previewPage)) {
      setHistory(prev => [...prev.slice(-49), position(activeMaterial, previewPage)]);
    }
    setActiveMaterial(material);
    setPreviewPage(page);
    setActiveCitationRefId(null);
  }

  function goBack() {
    for (let i = history.length - 1; i >= 0; i--) {
      const entry = history[i];
      const m = materials.find(item => item.material_id === entry.id);
      if (m && position(m, 1).revision === entry.revision) {
        setHistory(history.slice(0, i));
        openAt(m, entry.page, false);
        return;
      }
    }
    setHistory([]);
    setErrorBanner("之前的资料已移除或换版。");
  }

  function handleOpenPreview(material: MaterialItem, forceReload = false) {
    openAt(material);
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
      await api.changeLibrary(subject.subject_id, [targetId], { trashed: true });
      setSelected(ids => ids.filter(id => id !== targetId));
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

  function handleCitationJump(source: CitationSource, messageId:string) {
    const found = materials.find((m) => m.material_id === source.material_id);
    if (!found) {
      setErrorBanner("引用资料已移除，请检查回收站。");
      return;
    }
    if(source.revision_id && source.revision_id!==found.revision_id) {
      setErrorBanner("引用版本已变化，请先恢复原版本。"); return;
    }
    openAt(found, source.preview_page_no);
    setActiveCitationRefId(messageId+":"+source.ref_id);
    setCitationJumpKey((k) => k + 1);
  }

  const [attachment,setAttachment]=useState("");
  const fileSequence=useRef(0);
  const canOnlineChat = tutor.ready && !offlineMode && (useCodex?codexReady:!!llmSettings?.has_api_key);
  const packSequence=useRef(0);
  function resetConversation() {
    setFollow(undefined);
    packSequence.current++;
    fileSequence.current++;setAttachment("");
    setQuery(""); setPackPreview(null); setActiveCitationRefId(null); setErrorBanner(null);
  }
  function attach(file:File) {
    const seq=++fileSequence.current;
    if(!canOnlineChat || useCodex || !llmSettings?.accepts_image) {
      setErrorBanner("此来源仅支持文字，请粘贴文字或使用原文选区。");return;
    }
    if(!["image/png","image/jpeg"].includes(file.type) || file.size>5*1024*1024) {
      setErrorBanner("请使用 5 MB 内的 PNG 或 JPEG 图片。");return;
    }
    setErrorBanner(null);
    const input=new FileReader();
    input.onload=()=>{if(seq===fileSequence.current) setAttachment(String(input.result));};
    input.readAsDataURL(file);
  }
  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const file=Array.from(e.clipboardData.items).find(it=>it.type.startsWith("image/"))?.getAsFile();
    if(file) {
      e.preventDefault();
      attach(file);
    }
  }
  function buildRequest(text:string,reading:ReadingScope,mode:typeof chatMode) {
    const {label,...context}=reading;
    return {mode,query:text,...context,history:historyFor(messages,reading,follow?.id)};
  }
  function checkScope(reading:ReadingScope|null):reading is ReadingScope {
    if(!reading) { setErrorBanner("请先选择有效的资料范围。");return false; }
    if((reading.selection?.length||0)>4000) { setErrorBanner("选区超过 4000 字，请缩短或切换到当前页。");return false; }
    return true;
  }
  async function send(text:string,reading:ReadingScope|null,mode:typeof chatMode,image?:string,fromComposer=false) {
    if(!canOnlineChat || (!useCodex && !llmSettings) || !text || sending || tutor.controller.current || !checkScope(reading)) return;
    const controller=new AbortController();
    let id="";
    let progress="";
    const finish=(answer:Partial<Message>)=>setMessages(prev=>prev.map(m=>m.id===id?{...m,...answer}:m));
    try {
      tutor.controller.current=controller;
      id=crypto.randomUUID();
      const request=buildRequest(text,reading,mode);
      const terms=text;
      const allow_web=!useCodex && llmSettings?.supports_web_search && !!await studyDialog("允许本轮联网核实？","本地证据不足时，将从本轮问题提取关键词发往中文维基百科。取消则禁用本轮联网检索。\n"+terms,"允许搜索");
      if (controller.signal.aborted) return;
      if (fromComposer) {
        fileSequence.current++;
        setAttachment("");
        setQuery("");
      }
      setFollow(undefined);
      setSending(true);setErrorBanner(null);setPartial("");setPackPreview(null);
      packSequence.current++;
      setMessages(prev=>[...prev,{id:"u"+id,role:"user",content:text,reading,mode,hadImage:!!image},
        {id,role:"assistant",content:"",status:"pending"}]);
      let res:ChatResponse;
      if(useCodex) {
        const bridge=window.desktopBridge?.studyBridge;
        if(!bridge || image) throw Error("Codex 仅支持文字，未发送");
        controller.signal.addEventListener("abort",()=>{void bridge("client-stop",{id}).catch(()=>{});},{once:true});
        res=await bridge("client-ask",{id,subject:subject.subject_id,context:request}) as ChatResponse;
      } else {
        const payload={...request,session_id:tutor.current.id,request_id:id,allow_web,
          source_id:llmSettings!.source_id,image_base64:image,provider:llmSettings!.provider,model:image && llmSettings!.provider==="deepseek"?"deepseek-flash":llmSettings!.reasoning_model};
        res=await streamChat(subject.subject_id,payload,controller.signal,delta=>{
          if(!controller.signal.aborted) {progress+=delta;setPartial(progress);}
        });
      }
      if(controller.signal.aborted) throw new Error("已停止");
      if (!res || typeof res.answer_md !== "string" || !res.answer_md.trim()) throw Error("模型未返回正文，请重试或更换模型");
      const content=res.warning_banner && res.answer_md.startsWith(res.warning_banner)?
        res.answer_md.slice(res.warning_banner.length).trim():res.answer_md;
      finish({content,status:"done",badge:res.badge,warningBanner:res.warning_banner,sources:res.sources,
        webSources:res.web_sources,retrieval:res.retrieval});
    } catch(err) {
      const stopped=controller.signal.aborted;
      if (id) finish({status:stopped?"stopped":"failed",content:progress});
      if(!stopped) setErrorBanner(err instanceof Error?err.message.replace(/^.*?Error: /,""):"提问失败");
    } finally {
      if(tutor.controller.current===controller) {
        tutor.controller.current=null;setSending(false);setPartial("");
      }
    }
  }
  function handleSendChat(e:FormEvent) {
    e.preventDefault();
    if(!canOnlineChat || sending || tutor.controller.current || !query.trim() || !checkScope(requestScope)) return;
    void send(query.trim(),requestScope,chatMode,attachment||undefined,true);
  }
  async function handleCopyPromptPack() {
    if(!query.trim()) {setErrorBanner("请先填写问题。");return;}
    if(!checkScope(requestScope)) return;
    const seq=++packSequence.current;
    setErrorBanner(null);
    try {
      const request={...buildRequest(query.trim(),requestScope,chatMode),local_only:useCodex || offlineMode || !llmSettings?.has_api_key};
      const res=await api.promptPack(subject.subject_id,request);
      if(packSequence.current!==seq) return;
      setPackPreview(res.prompt_text);
      await navigator.clipboard?.writeText(res.prompt_text);
    } catch(err) {
      if(packSequence.current===seq) setErrorBanner(err instanceof ApiClientError?err.message:"生成或复制失败，请检查预览。");
    }
  }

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

  const notes = useNotes(subject.subject_id,scope,materials,localReadOnly,openAt,refreshMaterials);
  function saveAnswer(message:Message,question:string) {
    const safe=(text:string)=>text.replaceAll("[[","［［");
    const lines=["### "+safe(question),"AI 摘录 · "+(useCodex?"Codex":llmSettings?.provider||"API"),
      message.warningBanner||"",safe(message.content)];
    notes.append(lines.filter(Boolean).join("\n\n"));
    for(const source of message.sources||[]) {
      if(!message.content.includes("["+source.ref_id+"]"))continue;
      const file=materials.find(m=>m.material_id===source.material_id && m.revision_id===source.revision_id);
      if(!file || !source.revision_id || source.preview_page_no>file.page_count) {
        notes.append(source.ref_id+" · "+safe(source.filename)+"（原版本不可用）");
        continue;
      }
      const anchor=isMarkdown(file.filename)?"":"#page="+source.preview_page_no;
      notes.append(source.ref_id+" · [["+file.filename+anchor+"]]",file);
    }
    for(const web of message.webSources||[]) notes.append(safe(web.title+" · "+web.url));
    notes.setNotice("已添加到当前笔记，请核对后保存。");
  }
  function collect(m:MaterialItem,marks:import("@/lib/reading").Annotation[]) {
    const sections=marks.map(mark=>{
      const body=[mark.quote,mark.note].filter(Boolean).join("\n").replaceAll("\n","\n> ");
      return "> "+(body||"框选区域")+"\n\n[["+m.filename+"#page="+mark.page+"]]";
    });
    notes.append(["## "+(m.display_name||m.filename)+" · 批注汇总",...sections].join("\n\n"),m,true);
    setFocus(false);
  }
  function excerpt(m:MaterialItem,page:number,quote:string) {
    const source = "[["+m.filename+"#page="+page+"]]";
    notes.append((quote ? "> "+quote.replaceAll("\n","\n> ")+"\n\n" : "")+source,m);
    setFocus(false);
  }
  const side = materials.find(m => m.material_id === sideId && m.material_id !== activeMaterial?.material_id);
  function persist(m: MaterialItem, patch: {page?:number; zoom?:number; bookmarks?:number[]}) {
    if (!localReadOnly && !readerUnavailable.current) persistReading(readerId,m,patch,()=>setErrorBanner("阅读状态未写入资料库"));
  }

  return (
    <div
      ref={workbenchRef}
      data-testid="workspace-three-pane"
      className={`flex h-full min-h-0 w-full overflow-hidden bg-canvas ${focus && activeMaterial ? "[&>*:not(.reader)]:hidden" : ""}`}
    >
      {/* Left Column: Materials, Async Batch Upload, Collapsible Category Tree & Chapters */}
      <aside
        data-testid="workspace-pane-left"
        style={{ width: `${paneWidths.leftPct}%` }}
        className="flex min-w-0 shrink-0 flex-col overflow-y-auto bg-canvas"
      >
        <div className="flex h-12 shrink-0 flex-col justify-center border-b border-line bg-paper/75 px-3.5">
          <p className="truncate font-serif text-[15px] font-semibold leading-tight text-ink-900">
            {subject.name}
          </p>
          <p className="text-2xs text-ink-500">{materials.length} 份资料 · {chapters.length} 个章节</p>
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
            <span className="text-[11px] text-ink-500">单个文件 ≤ 50 MB</span>
          </div>

          <div hidden={uploadSectionCollapsed} className="mt-2 space-y-2">
              <div
                data-testid="upload-dropzone"
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!localReadOnly) setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`rounded-lg border border-dashed p-2 text-center text-xs transition ${
                  localReadOnly
                    ? "border-line bg-sunken/60 text-ink-400"
                    : isDragging
                    ? "border-clay-400 bg-clay-50 text-clay-700"
                    : "border-line-strong bg-paper/70 text-ink-600 hover:border-clay-300 hover:bg-clay-50/40"
                }`}
              >
                <div className="flex flex-wrap justify-center gap-1.5">
                  <button type="button" disabled={localReadOnly} className="btn-primary btn-sm flex-1 whitespace-nowrap !px-1 !text-xs"
                    onClick={() => folderInput.current?.click()}>
                    <FolderOpen size={15} /> 导入文件夹
                  </button>
                  <button type="button" disabled={localReadOnly} className="btn-secondary btn-sm flex-1 whitespace-nowrap !px-1 !text-xs"
                    onClick={() => zipInput.current?.click()}>导入 ZIP</button>
                  <button type="button" disabled={localReadOnly} className="btn-secondary btn-sm flex-1 whitespace-nowrap !px-1 !text-xs"
                    onClick={() => fileInput.current?.click()}>
                    <UploadCloud size={15} /> 选文件
                  </button>
                </div>
                <input ref={zipInput} type="file" multiple accept=".zip" disabled={localReadOnly}
                  data-testid="upload-zip-input" className="hidden" onChange={handleSelection} />
                <input ref={fileInput} type="file" multiple accept={offlineMode ? ".pdf,.md,.markdown" : ACCEPT_MATERIALS} disabled={localReadOnly}
                  data-testid="upload-material-input" className="hidden" onChange={handleSelection} />
                <input ref={folderInput} type="file" multiple {...{ webkitdirectory: "" }} disabled={localReadOnly}
                  data-testid="upload-folder-input" className="hidden" onChange={handleSelection} />
                <p className="mt-2 text-[11px] leading-5">
                  {offlineMode ? "离线支持 PDF、Markdown 及包含这些资料的 ZIP，不调用云服务" : "拖入文件夹，自动创建章节并分类"}
                  {!offlineMode && <><br />MD · PDF · PPT · Word · 图片 · ZIP</>}
                </p>
              </div>
              <FolderReview subject={subject.subject_id} offline={offlineMode} busy={!!batchProgress || localReadOnly} commit={enqueueFilesUpload}/>
              {batchProgress && uploadQueueRef.current.length > 0 && <button className="text-xs text-clay-700"
                onClick={() => { skippedRef.current += uploadQueueRef.current.length; uploadQueueRef.current = []; }}>取消剩余导入</button>}
              {pending.length > 0 && <div className="space-y-1 rounded-lg border border-line bg-paper p-2 text-xs">
                <div className="flex justify-between"><strong>待处理 · {pending.length}</strong>
                  <button onClick={() => setPending([])}>全部跳过</button></div>
                {pending.slice(0, 5).map(({ entry, reason, mid }, i) => {
                  const existing = materials.find(m => m.material_id === mid);
                  const remove = () => setPending(prev => prev.filter(p => p.entry !== entry));
                  return <div key={i} className="border-t border-line pt-1">
                    <p className="break-all">{entry.relativePath || entry.file.name} · {reason}</p>
                    <div className="flex flex-wrap gap-2 text-clay-700">
                      {reason === "同路径内容已变" && existing?.revision_id && <button disabled={localReadOnly}
                        title="旧版和旧题目将移入回收站" onClick={async () => {
                          if (!existing.revision_id || !await studyDialog("更新资料","旧版及其关联题目将移入回收站，可作为独立副本恢复。","更新版本")) return;
                          remove();
                          enqueueFilesUpload([{ ...entry, replace: { id: existing.material_id, revision: existing.revision_id } }]);
                        }}>更新版本</button>}
                      {existing && <button onClick={() => handleOpenPreview(existing)}>查看已有</button>}
                      <button disabled={localReadOnly} onClick={() => { remove(); enqueueFilesUpload([{ ...entry, copy: !!mid }]); }}>
                        {mid ? "另存副本" : "重试"}</button>
                      <button onClick={remove}>跳过</button>
                    </div>
                  </div>;
                })}
              </div>}
              {importSummary && <p role="status" className="text-xs text-clay-700">{importSummary}</p>}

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
                      {batchPercent}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-sunken">
                    <div
                      className="h-full bg-clay-400 transition-[width] duration-300"
                      style={{
                        width: `${batchPercent}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {task && !batchProgress && task.status !== "done" && (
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
                          : "bg-clay-400"
                      }`}
                      style={{ width: `${task.progress_pct}%` }}
                    />
                  </div>
                  {task.error && <p className="mt-1 text-cinnabar-600">{task.error.message}</p>}
                </div>
              )}
          </div>
        </div>

        <div className="space-y-4 p-3">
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

            {!materialSectionCollapsed && <>
              <input type="search" className="input mb-1 w-full !py-1 !text-xs" placeholder="筛选文件名或标签"
                aria-label="筛选文件名或标签" value={filter} onChange={e => { setFilter(e.target.value); setSelected([]); }} />
              <LibraryTools sid={subject.subject_id} materials={materials} selected={selected} setSelected={setSelected}
                folder={folder} setFolder={setFolder} starred={starred} setStarred={setStarred} offline={localReadOnly}
                refresh={refreshMaterials} report={setErrorBanner} />
            </>}
            {!materialSectionCollapsed && (groupedCategories.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line-strong bg-paper/60 py-5 text-center text-[11px] text-ink-400">
                {materials.length ? "没有符合条件的资料" : "暂无资料，可拖入 PPT/PDF/Word 文件"}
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
                                draggable={!localReadOnly}
                                onDragStart={e => {
                                  e.dataTransfer.effectAllowed = "move";
                                  e.dataTransfer.setData("application/x-study-material", m.material_id);
                                }}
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
                                  {!localReadOnly && <input type="checkbox" aria-label={"选择 " + m.filename}
                                    checked={selected.includes(m.material_id)} onClick={e => e.stopPropagation()}
                                    onDoubleClick={e => e.stopPropagation()} onChange={e => setSelected(e.target.checked
                                      ? [...selected, m.material_id] : selected.filter(id => id !== m.material_id))} />}
                                  <FileText
                                    className={`h-3.5 w-3.5 shrink-0 ${
                                      isPreviewFailed
                                        ? "text-cinnabar-500"
                                        : isActive
                                        ? "text-clay-600"
                                        : visual.icon
                                    }`}
                                  />
                                  <div className="min-w-0">
                                    <span className="block truncate font-medium" title={m.filename}>
                                      {m.favorite && "★ "}{m.display_name || m.filename}
                                    </span>
                                    {(m.folder || m.tags?.length) ? <span className="block truncate text-[10px] text-ink-500"
                                      title={m.folder}>{[m.folder, ...(m.tags || []).map(t => "#" + t)].filter(Boolean).join(" · ")}</span> : null}
                                  </div>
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

      {/* Native Markdown or paginated PDF */}
      <section
        data-testid="workspace-pane-middle"
        style={{ width: focus && activeMaterial ? "100%" : `${paneWidths.middlePct}%` }}
        className="reader flex min-w-0 shrink-0 flex-col"
      >
        {activeMaterial && <ReadingTabs scope={scope} materials={materials} active={activeMaterial}
          offline={localReadOnly} onMarks={bookmarks => persist(activeMaterial,{bookmarks})}
          page={previewPage} back={history.length ? goBack : undefined} open={openAt}
          focus={focus} toggleFocus={() => setFocus(value => !value)}
          compare={materials.length > 1 && <label className="relative cursor-pointer rounded px-1.5 py-1 text-clay-700 hover:bg-paper focus-within:ring-2 focus-within:ring-clay-400">
            {side ? "对照中" : "对照"} ▾
            <select aria-label="分屏对照" className="absolute inset-0 w-full cursor-pointer opacity-0"
              value={side?.material_id || ""} onChange={e=>{
                const next = materials.find(m => m.material_id === e.target.value);
                setSideId(next?.material_id || "");
                setSidePage(next ? lastPage(scope,next) : 1);
              }}>
              <option value="">{side ? "关闭分屏" : "选择第二份资料"}</option>
              {materials.filter(m=>m.material_id!==activeMaterial.material_id).map(m=>
                <option key={m.material_id} value={m.material_id}>{[m.folder,m.display_name || m.filename].filter(Boolean).join("/")}</option>)}
            </select>
          </label>} />}
        <div className="flex min-h-0 flex-1 overflow-auto">
        <div onMouseUp={e=>{
          const sel=window.getSelection();
          if(sel && !sel.isCollapsed && sel.anchorNode && sel.focusNode && e.currentTarget.contains(sel.anchorNode) &&
            e.currentTarget.contains(sel.focusNode)) {
              const leaf=selectionPage(sel);
              if(leaf && !leaf.contains(sel.focusNode)) {setErrorBanner("请在同一页内选择原文");return;}
              if(leaf && Number(leaf.getAttribute("data-reader-page"))!==previewPage) {
                setPreviewPage(Number(leaf.getAttribute("data-reader-page")));
              }
              const page=Number(leaf?.getAttribute("data-reader-page"))||previewPage;
              apiTutor.setQuote(sel.toString().trim(),page);codexTutor.setQuote(sel.toString().trim(),page);}
        }} className={side ? "min-w-[300px] flex-1" : "min-w-0 flex-1"}>
        {activeMaterial && isMarkdown(activeMaterial.filename) ? (
          <MarkdownPreviewPane
            index={notes.indexes.find(i=>i.material_id===activeMaterial.material_id && i.revision_id===activeMaterial.revision_id)}
            jump={notes.jump} consumed={()=>notes.setJump(undefined)} follow={notes.follow}
            storageKey={readerKey(scope, activeMaterial)}
            key={[activeMaterial.material_id, activeMaterial.revision_id, previewVersion, citationJumpKey].join("-")}
            material={activeMaterial}
            onOpenRaw={() => void handleOpenRawFile(activeMaterial)}
          />
        ) : (
          <PdfPreviewPane
            storageKey={activeMaterial ? readerKey(scope, activeMaterial) : undefined}
            key={activeMaterial?.revision_id}
            reader={readerId} offline={localReadOnly}
            onCrop={canOnlineChat && !useCodex && llmSettings?.accepts_image && !sending ? (image,page)=>{
              setPreviewPage(page); setFocus(false); notes.setPanel("AI");setFollow(undefined);
              tutor.lock(null);tutor.setKind("当前页");setChatMode("solve_problem");attach(image);
              requestAnimationFrame(()=>queryInput.current?.focus());
            }:undefined}
            onCollect={marks=>activeMaterial && collect(activeMaterial,marks)}
            onExcerpt={(quote,page)=>activeMaterial && excerpt(activeMaterial,page,quote)}
            onZoom={zoom => activeMaterial && persist(activeMaterial,{zoom})}
            material={activeMaterial}
            targetPage={previewPage}
            previewVersion={previewVersion}
            citationJumpKey={citationJumpKey}
            regenerating={Boolean(activeMaterial && regeneratingId === activeMaterial.material_id)}
            onPageChange={setPreviewPage}
            onRetryConvert={offlineMode ? undefined : (m) => void handleRegeneratePreview(m)}
            onOpenRawFile={(m) => void handleOpenRawFile(m)}
          />
        )}
        </div>
        {side && <div key={side.revision_id || side.material_id} className="min-w-[300px] flex-1 border-l-2 border-line">
          {isMarkdown(side.filename) ?
            <MarkdownPreviewPane index={notes.indexes.find(i=>i.material_id===side.material_id)} follow={notes.follow} storageKey={readerKey(scope,side)} material={side} onOpenRaw={()=>void handleOpenRawFile(side)} /> :
            <PdfPreviewPane storageKey={readerKey(scope,side)} material={side} targetPage={sidePage}
              reader={readerId} offline={localReadOnly} onCollect={marks=>collect(side,marks)} onExcerpt={(quote,page)=>excerpt(side,page,quote)} onZoom={zoom => persist(side,{zoom})}
              onPageChange={page => {
                setSidePage(page);
                savePreference(readerKey(scope,side)+":page",page);
                persist(side,{page});
              }} onOpenRawFile={m=>void handleOpenRawFile(m)} />}
        </div>}
        </div>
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
        <nav className="flex shrink-0 gap-1 border-b border-line px-3 py-1 text-sm" aria-label="阅读工具">
          {(["AI","笔记","关联"] as const).map(name=><button key={name} className="reader-action"
            aria-pressed={notes.panel===name} onClick={()=>notes.setPanel(name)}>{name==="AI"?"AI 助教":name}</button>)}
        </nav>
        {notes.panel==="关联" && readerId && activeMaterial && <Relations key={[activeMaterial.material_id, activeMaterial.revision_id].join("-")}
          reader={readerId} active={activeMaterial} page={previewPage} refresh={refreshMaterials} open={(sub,hit)=>{
            if(sub.subject_id!==subject.subject_id){onRelated?.(sub,hit);return;}
            const m=materials.find(m=>m.material_id===hit.material_id);if(m)openAt(m);
          }}/>}
        {notes.panel !== "AI" ? <NoteDesk notes={notes} active={activeMaterial} page={previewPage} /> : <>
        <div className="flex shrink-0 flex-col gap-2 border-b border-line bg-paper px-3 py-2">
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
            <div className="w-full min-w-0">
              {(codexReady || useCodex) && <div className="mb-2 flex gap-2 text-xs">
                <select aria-label="AI 来源" className="min-w-0 flex-1 bg-transparent" disabled={sending}
                  value={useCodex?"codex":"api"} onChange={e=>{
                    resetConversation();setUseCodex(e.target.value==="codex");
                  }}>
                  <option value="api">{llmSettings?.provider||"DeepSeek"} API</option>
                  <option disabled={!codexReady} value="codex">Codex CLI · ChatGPT 额度</option>
                </select>
              </div>}
              {!follow && <TutorControls t={tutor} busy={sending || !tutor.ready} reset={resetConversation}
                model={useCodex?"Codex · 仅文字":llmSettings?.has_api_key ? llmSettings.provider+" · "+llmSettings.reasoning_model : "模式 B · 无 Key"} />}
            </div>
          </div>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {messages.length === 0 && (
            <div className="mx-auto max-w-md pt-[10%]">
              <Sparkles className="mb-4 h-6 w-6 text-clay-500" />
              <h2 className="text-[22px] font-bold">{chatMode === "concept" ? "想弄懂哪个知识点？" : "哪一步卡住了？"}</h2>
              <p className="mt-2 text-[13px] leading-6 text-ink-500">
                {canOnlineChat ? "默认使用选区或当前页。点击回答中的引用可返回原文。"
                  : "输入问题后，复制带有课程资料的提示词，粘贴到你常用的 AI 对话中。"}
              </p>
              <div className="mt-5 divide-y divide-line border-y border-line">
                {(chatMode === "concept"
                  ? ["梳理这一章的核心概念", "比较两个容易混淆的知识点", "根据考点出三道自测题"]
                  : ["解释这道题用到的定理", "只给提示，先不要告诉我答案", "帮我检查解题步骤"]
                ).map((hint) => (
                  <button key={hint} type="button" disabled={offlineMode}
                    className="flex w-full items-center justify-between gap-2 py-3 text-left text-[13px] text-ink-700 transition hover:text-clay-600"
                    onClick={() => { setQuery(hint + "，"); queryInput.current?.focus(); }}>
                    {hint}<ArrowUp className="h-4 w-4 rotate-45 text-clay-500" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg,index) =>
            msg.status==="pending"? null : msg.role === "user" ? (
              <div
                key={msg.id}
                className="ml-auto max-w-[85%] rounded-lg rounded-br-sm border border-clay-200/80 bg-clay-50 px-3.5 py-2.5 text-[14px] leading-relaxed text-ink-900 shadow-card"
              >
                <p className="truncate text-xs text-ink-500" title={msg.reading?.selection||msg.reading?.label}>{msg.reading?.label}</p>
                {msg.hadImage && <p className="text-xs">本轮含截图，未保存图片</p>}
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

                  {msg.status!=="done" && <p className="text-xs text-clay-700">{msg.status==="stopped"?"已停止":"回答失败"} · 未完成</p>}
                  {msg.retrieval==="lexical" && <p className="text-xs text-ink-500">仅使用本地文字检索</p>}
                  <MarkdownMath
                    content={msg.content}
                    sources={msg.sources || []}
                    activeRefId={activeCitationRefId?.startsWith(msg.id+":")?activeCitationRefId.split(":")[1]:null}
                    onCitationClick={source=>handleCitationJump(source,msg.id)}
                  />

                  <div className="study-actions flex flex-wrap gap-1 text-xs text-ink-500">
                    {msg.status==="done" && msg.content && msg.badge!=="web_search_unavailable" &&
                      <button disabled={localReadOnly || notes.busy} onClick={()=>saveAnswer(msg,messages[index-1]?.content||"问答")}>插入笔记</button>}
                    {msg.content && <button onClick={()=>void navigator.clipboard.writeText(msg.content)}>复制</button>}
                    {msg.status==="done" && msg.badge!=="web_search_unavailable" && !messages[index-1]?.hadImage &&
                      <button disabled={sending} onClick={()=>{
                        const prior=messages[index-1];
                        if(prior?.reading) {
                          setFollow({id:msg.id,question:prior.content,scope:prior.reading});
                          setPackPreview(null);
                          queryInput.current?.focus();
                        }
                      }}>追问</button>}
                    <button disabled={sending || !!follow || !canOnlineChat} onClick={async()=>{
                      const prior=messages[index-1];
                      if(prior?.hadImage) {setErrorBanner("请重新附加原截图后提问。");return;}
                      if(prior?.reading && prior.mode && await studyDialog("重试提问","将按原范围重新发送，可能重复计费。","重新发送"))
                        void send(prior.content,prior.reading,prior.mode);
                    }}>重试</button>
                  </div>
                  {msg.sources?.some(s=>msg.content.includes("["+s.ref_id+"]")) && (
                    <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line-soft pt-3">
                      {msg.sources.filter(s=>msg.content.includes("["+s.ref_id+"]")).map((src) => {
                        const active = activeCitationRefId === msg.id+":"+src.ref_id;
                        return (
                          <button
                            key={`${msg.id}-${src.ref_id}-${src.chunk_id}`}
                            type="button"
                            data-testid={`source-strip-${src.ref_id}`}
                            title={src.snippet || `${src.filename} 第 ${src.preview_page_no} 页`}
                            onClick={() => handleCitationJump(src,msg.id)}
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

                  {!!msg.sources?.some(s=>!msg.content.includes("["+s.ref_id+"]")) && <details className="text-xs text-ink-500">
                    <summary>其他检索结果</summary>
                    {msg.sources.filter(s=>!msg.content.includes("["+s.ref_id+"]")).map(s=><button key={s.ref_id}
                      onClick={()=>handleCitationJump(s,msg.id)} className="block truncate">{s.filename} · p.{s.preview_page_no}</button>)}
                  </details>}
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

          {sending && <div className="break-words text-sm" aria-busy="true">
            {partial ? <MarkdownMath content={partial}/> : useCodex ? "正在等待 Codex 返回完整回答…" : "正在检索资料，等待回答…"}
          </div>}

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
          {useCodex && <p className="mb-1 text-xs text-ink-500">发送问题、同范围近期对话和命中片段到 Codex。无联网核实，不自动切换 API。</p>}
          {errorBanner && (
            <div
              data-testid="workspace-error-banner"
              className="mb-2 rounded-md border border-cinnabar-200 bg-cinnabar-50 px-3 py-1.5 text-xs text-cinnabar-700"
            >
              {errorBanner}
            </div>
          )}

          <div className="rounded-lg border border-line-strong bg-raised p-2.5 shadow-lift transition focus-within:border-clay-400 focus-within:shadow-focus">
            {attachment && <div className="mb-1 flex items-center gap-2 text-xs">
              <img className="max-h-24 max-w-[40%] object-contain" src={attachment} alt="待发送截图"/>
              <span>发送给 {llmSettings?.provider==="deepseek"?"deepseek-flash":llmSettings?.reasoning_model}，按 API 计费</span>
              <button type="button" onClick={()=>setAttachment("")}>移除</button>
            </div>}
            {follow && <div className="flex items-center gap-2 rounded-lg bg-clay-50 p-2 text-xs">
              <span className="min-w-0 flex-1 truncate" title={follow.question}>追问「{follow.question}」 · {follow.scope.label}</span>
              <button type="button" className="btn-secondary btn-sm" onClick={()=>{setFollow(undefined);setPackPreview(null);}}>取消追问</button>
            </div>}
            <textarea
              ref={queryInput}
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
                  ? "离线模式下已暂停 AI 联网答疑，可继续查看本地课件与笔记"
                  : "输入概念或题目，Shift+Enter 换行…"
              }
              className="w-full resize-none bg-transparent px-1 py-0.5 text-sm leading-6 text-ink-900 placeholder:text-ink-400 focus:outline-none"
            />

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {canOnlineChat && !useCodex && llmSettings?.accepts_image && <label className="cursor-pointer text-xs">
                  截图<input className="hidden" type="file" accept="image/png,image/jpeg"
                    onChange={e=>{const file=e.target.files?.[0]; if(file) attach(file); e.target.value="";}} />
                </label>}
                {sending && <button type="button" className="text-xs text-cinnabar-600" onClick={()=>tutor.controller.current?.abort()}>停止</button>}
                <button
                  type="button"
                  data-testid="prompt-pack-btn" disabled={!!attachment}
                  onClick={() => void handleCopyPromptPack()}
                  className={`inline-flex h-7 items-center gap-1 rounded border px-2.5 text-xs font-medium transition ${
                    llmSettings?.has_api_key === false
                      ? "border-clay-200 bg-clay-50 text-clay-700 hover:bg-clay-100/80"
                      : "border-line bg-paper text-ink-700 hover:border-clay-300 hover:bg-clay-50/50 hover:text-clay-700"
                  }`}
                >
                  <ClipboardCopy className="h-3.5 w-3.5" />
                  复制提示词
                </button>
              </div>
              <button
                type="submit"
                data-testid="chat-send-btn"
                disabled={!canOnlineChat || sending || !query.trim() || !requestScope}
                className="btn-primary btn-sm !h-8 !px-3.5 !text-xs"
              >
                <ArrowUp className="h-3.5 w-3.5" />
                {sending ? "思考中..." : "发送"}
              </button>
            </div>
          </div>
        </form>
        </>}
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
          onRegeneratePreview={offlineMode ? undefined : (m) => void handleRegeneratePreview(m)}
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
                  <h3 className="font-serif text-[17px] font-semibold text-ink-900">移入回收站？</h3>
                  <p className="mt-1.5 break-all text-xs leading-relaxed text-ink-600">
                    移除「<span className="font-semibold text-ink-900">{deleteTarget.filename}</span>
                    」后，关联题目和检索结果将隐藏。可从资料列表的回收站恢复。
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
                {deleting ? "正在移入..." : "移入回收站"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
