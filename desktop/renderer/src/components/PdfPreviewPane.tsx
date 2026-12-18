import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  MonitorPlay,
  RefreshCw,
  ScrollText,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { KeyboardEvent, MouseEvent as ReactMouseEvent, useCallback, useEffect, useRef, useState } from "react";
import {ContinuousPdf,zoomFraction} from "./ContinuousPdf";
import { PageOverlay, PdfTools, usePdfTools } from "./PdfTools";
import { readPreference, savePreference } from "@/lib/reading";
import { fetchLocalBinary, getRuntimeConfig } from "@/lib/api";
import type { MaterialItem } from "@/lib/types";

interface PdfPreviewPaneProps {
  reader?: string;
  onCrop?: (image:File,page:number)=>void;
  onCollect?: (marks:import("@/lib/reading").Annotation[])=>void;
  onExcerpt?: (quote:string,page:number)=>void;
  offline?: boolean;
  onZoom?: (value:number) => void;
  storageKey?: string;
  material: MaterialItem | null;
  targetPage: number;
  previewVersion?: number;
  citationJumpKey?: number;
  regenerating?: boolean;
  onPageChange: (page: number) => void;
  onRetryConvert?: (material: MaterialItem) => void;
  onOpenRawFile?: (material: MaterialItem) => void;
}

interface PdfjsRuntimePaths {
  cMapUrl: string;
  standardFontDataUrl: string;
}

type ViewerMode = "slide" | "document";

let cachedWorkerBlobUrl: string | null = null;
let workerInitPromise: Promise<PdfjsRuntimePaths> | null = null;

function isPresentationFilename(filename: string | null | undefined): boolean {
  return Boolean(filename && /\.(pptx?|key)$/i.test(filename));
}

function clampZoom(value: number): number {
  return Math.round(Math.min(3.0, Math.max(0.5, value)) * 100) / 100;
}

async function ensurePdfjsConfigured(pdfjs: typeof import("pdfjs-dist")): Promise<PdfjsRuntimePaths> {
  if (!workerInitPromise) {
    workerInitPromise = (async () => {
      const cfg = await getRuntimeConfig();
      const baseUrl = (cfg.pdfjsAssetBaseUrl || "/pdfjs").replace(/\/+$/, "");
      const workerEndpoint = `${baseUrl}/pdf.worker.min.mjs`;

      if (!cachedWorkerBlobUrl) {
        try {
          const resp = await fetch(workerEndpoint);
          if (resp.ok) {
            const code = await resp.text();
            cachedWorkerBlobUrl = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
          }
        } catch {
          // Fall back to direct URL if fetch is unavailable in test environments.
        }
      }

      pdfjs.GlobalWorkerOptions.workerSrc = cachedWorkerBlobUrl || workerEndpoint;
      return {
        cMapUrl: `${baseUrl}/cmaps/`,
        standardFontDataUrl: `${baseUrl}/standard_fonts/`,
      };
    })();
  }
  return workerInitPromise;
}

export function PdfPreviewPane({
  reader, offline = false, onZoom, onExcerpt, onCollect, onCrop,
  storageKey,
  material,
  targetPage,
  previewVersion = 0,
  citationJumpKey = 0,
  regenerating = false,
  onPageChange,
  onRetryConvert,
  onOpenRawFile,
}: PdfPreviewPaneProps) {
  const tools = usePdfTools(material,reader);
  const { rotation,setRendered,setDraft } = tools;
  useEffect(() => { setDraft(null); }, [material?.material_id, setDraft]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const jumpInputRef = useRef<HTMLInputElement | null>(null);
  const lastWheelFlipAtRef = useRef<number>(0);
  const panCleanupRef = useRef<(() => void) | null>(null);

  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 640,
    height: 600,
  });
  const restored = useRef("");
  const [totalPages, setTotalPages] = useState<number>(material?.page_count || 1);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadedBytes, setLoadedBytes] = useState<Uint8Array | null>(null);
  const [pdfDoc, setPdfDoc] = useState<import("pdfjs-dist").PDFDocumentProxy | null>(null);
  const zoomAnchor=useRef<{page:string;fraction:number;y:number;x:number;horizontal:number;vertical:number}|null>(null);
  const [zoom, setZoom] = useState<number>(() => {
    const value = storageKey ? readPreference<number>(storageKey + ":zoom", 1) : 1;
    return Number.isFinite(value) ? clampZoom(value) : 1;
  });
  useEffect(() => {
    if (storageKey) savePreference(storageKey + ":zoom", zoom);
    onZoom?.(zoom);
  }, [storageKey, zoom]);
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<ViewerMode>(() =>
    isPresentationFilename(material?.filename) ? "slide" : "document"
  );
  const [editingPage, setEditingPage] = useState<boolean>(false);
  const [pageDraft, setPageDraft] = useState<string>(String(targetPage));
  const [jumpHighlight, setJumpHighlight] = useState<boolean>(false);

  const materialId = material?.material_id ?? null;
  const materialStatus = material?.status ?? null;
  const materialPreviewError = material?.preview_error ?? null;
  const materialFilename = material?.filename ?? null;

  useEffect(() => {
    if (!citationJumpKey) return;
    setJumpHighlight(true);
    const timer = setTimeout(() => setJumpHighlight(false), 1600);
    return () => clearTimeout(timer);
  }, [citationJumpKey]);

  useEffect(() => {
    setViewMode(isPresentationFilename(materialFilename) ? "slide" : "document");
    if (!storageKey) setZoom(1.0);
    setEditingPage(false);
    setIsPanning(false);
  }, [materialId, materialFilename]);

  useEffect(() => {
    restored.current = "";
    const el = containerRef.current;
    if (el && viewMode==="slide") {
      el.scrollLeft = 0;
      el.scrollTop = 0;
    }
  }, [materialId, targetPage]);

  useEffect(() => {
    return () => {
      panCleanupRef.current?.();
    };
  }, []);

  useEffect(() => {
    if (!editingPage) {
      setPageDraft(String(targetPage));
    }
  }, [targetPage, editingPage]);

  useEffect(() => {
    if (editingPage && jumpInputRef.current) {
      jumpInputRef.current.focus();
      jumpInputRef.current.select();
    }
  }, [editingPage]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const applySize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 || h > 0) {
        setContainerSize((prev) => ({
          width: w > 0 ? w : prev.width,
          height: h > 0 ? h : prev.height,
        }));
      }
    };
    applySize();

    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(applySize, 60);
    });
    observer.observe(el);
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }, [materialId]);

  useEffect(() => {
    let cancelled = false;
    if (!materialId) {
      setLoadedBytes(null);
      setPdfDoc(null);
      setTotalPages(1);
      setErrorMsg(null);
      return;
    }

    if (materialStatus === "preview_failed") {
      setLoadedBytes(null);
      setPdfDoc(null);
      setTotalPages(0);
      setLoading(false);
      setErrorMsg(materialPreviewError || "预览 PDF 转换失败，请点击「重试转预览」");
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setTotalPages(Math.max(1, material?.page_count || 1));

    void fetchLocalBinary(`/local/files/preview/${materialId}`)
      .then((buf) => {
        if (!cancelled) {
          setLoadedBytes(new Uint8Array(buf));
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "加载本地 PDF 预览失败");
          setLoadedBytes(null);
          setPdfDoc(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [materialId, materialStatus, materialPreviewError, previewVersion]);

  useEffect(() => {
    let cancelled = false;
    let activeDoc: import("pdfjs-dist").PDFDocumentProxy | null = null;

    if (!loadedBytes) {
      setPdfDoc(null);
      return;
    }

    const ctx = document.createElement("canvas").getContext?.("2d");
    if (!ctx) {
      // Headless/jsdom environment without canvas 2D implementation.
      return;
    }

    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        const { cMapUrl, standardFontDataUrl } = await ensurePdfjsConfigured(pdfjs);
        const loadingTask = pdfjs.getDocument({
          data: loadedBytes.slice(),
          cMapUrl,
          cMapPacked: true,
          standardFontDataUrl,
          useSystemFonts: true,
        });
        const doc = await loadingTask.promise;
        if (cancelled) {
          void doc.destroy();
          return;
        }
        activeDoc = doc;
        setPdfDoc(doc);
        setTotalPages(doc.numPages);
        setErrorMsg(null);
      } catch (err: unknown) {
        if (!cancelled) {
          const reason = err instanceof Error ? err.message : "未知渲染错误";
          setPdfDoc(null);
          setErrorMsg(`PDF 解析渲染失败：${reason}`);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (activeDoc) {
        void activeDoc.destroy();
      }
    };
  }, [loadedBytes]);

  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    if (!pdfDoc || viewMode !== "slide" || !canvasRef.current) {
      return;
    }
    const canvas = canvasRef.current;
    const ctx = canvas.getContext?.("2d");
    if (!ctx) {
      return;
    }

    void (async () => {
      try {
        const clamped = Math.max(1, Math.min(targetPage, pdfDoc.numPages));
        const page = await pdfDoc.getPage(clamped);
        if (cancelled) return;

        const angle = (page.rotate + rotation) % 360;
        const baseViewport = page.getViewport({ scale: 1, rotation:angle });
        const availW = Math.max(280, containerSize.width - 48);
        const availH = Math.max(240, containerSize.height - 92);
        const widthFit = availW / baseViewport.width;
        const heightFit = availH / baseViewport.height;
        const baseFitScale =
          Math.max(0.35, Math.min(widthFit, heightFit, 3.0));

        const displayScale = baseFitScale * zoom;
        const viewport = page.getViewport({ scale: displayScale, rotation:angle });

        // Crisp HiDPI backing canvas (especially sharp for PPT slide vector text/diagrams).
        const baseDpr = Math.max(window.devicePixelRatio || 1, 1.5);
        const preferredDpr = Math.min(baseDpr * (viewMode === "slide" ? 1.25 : 1.0), 3.0);
        const maxDimScale = Math.min(
          4096 / Math.max(1, viewport.width),
          4096 / Math.max(1, viewport.height)
        );
        const renderDpr = Math.max(1, Math.min(preferredDpr, maxDimScale));

        canvas.width = Math.floor(viewport.width * renderDpr);
        canvas.height = Math.floor(viewport.height * renderDpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(renderDpr, 0, 0, renderDpr, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.clearRect(0, 0, viewport.width, viewport.height);

        const task = page.render({ canvasContext: ctx, viewport });
        renderTask = task;
        await task.promise;
        if (!cancelled) setRendered({page,viewport,rotation});
        const el = containerRef.current;
        const scrollKey = storageKey + ":scroll:" + targetPage;
        if (!cancelled && storageKey && el && restored.current !== scrollKey) {
          const saved = readPreference<number[]>(scrollKey, []);
          if (Array.isArray(saved) && saved.length === 2 && saved.every(Number.isFinite)) {
            el.scrollLeft = saved[0];
            el.scrollTop = saved[1];
          }
          restored.current = scrollKey;
        }

        // Pre-warm next page metadata/resources for smoother slide flipping.
        if (!cancelled && clamped < pdfDoc.numPages) {
          void pdfDoc.getPage(clamped + 1).catch(() => {});
        }
      } catch (err: unknown) {
        if (
          !cancelled &&
          err &&
          typeof err === "object" &&
          (err as { name?: string }).name !== "RenderingCancelledException"
        ) {
          const reason = err instanceof Error ? err.message : "页面渲染异常";
          setErrorMsg(`第 ${targetPage} 页渲染失败：${reason}`);
        }
      }
    })();

    return () => {
      cancelled = true;
      setRendered(null);
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore cancellation race
        }
      }
    };
  }, [pdfDoc, targetPage, containerSize.width, containerSize.height, zoom, viewMode, rotation, setRendered]);

  useEffect(() => {
    if (pdfDoc && targetPage > pdfDoc.numPages) onPageChange(pdfDoc.numPages);
  }, [pdfDoc, targetPage, onPageChange]);
  // Zoom changes virtual estimates first, then PDF.js supplies measured page sizes.
  useEffect(()=>{
    const anchor=zoomAnchor.current;
    zoomAnchor.current=null;
    const el=containerRef.current;
    if(!anchor || !el || viewMode!=="document") return;
    const content=el.querySelector("[data-index]")?.parentElement;
    if(!content)return;
    let estimated=false;
    const align=()=>{
      const leaf=el.querySelector('[data-reader-page="'+anchor.page+'"]');
      if(!leaf){
        // Large jumps can temporarily unmount the page until the virtual range catches up.
        if(!estimated) el.scrollTop=anchor.vertical*el.scrollHeight-anchor.y;
        estimated=true;
        return;
      }
      if(leaf.parentElement) observer.observe(leaf.parentElement,changes);
      const box=leaf.getBoundingClientRect();
      el.scrollTop+=box.top-el.getBoundingClientRect().top+anchor.fraction*box.height-anchor.y;
      el.scrollLeft=anchor.horizontal*el.scrollWidth-anchor.x;
    };
    const observer=new MutationObserver(align);
    const changes={attributes:true,attributeFilter:["style"]};
    observer.observe(content,{...changes,childList:true});
    align();
    const stop=()=>{
      observer.disconnect();
      el.removeEventListener("wheel",stop);
      el.removeEventListener("pointerdown",stop);
    };
    el.addEventListener("wheel",stop);
    el.addEventListener("pointerdown",stop);
    const timer=setTimeout(stop,450);
    return ()=>{clearTimeout(timer);stop();};
  },[zoom,viewMode,citationJumpKey]);

  const effectiveTotalPages = pdfDoc?.numPages ?? Math.max(totalPages, material?.page_count || 0, targetPage, 1);

  const goPrevPage = useCallback(() => {
    if (errorMsg || targetPage <= 1) return;
    onPageChange(Math.max(1, targetPage - 1));
  }, [errorMsg, onPageChange, targetPage]);

  const goNextPage = useCallback(() => {
    if (errorMsg || targetPage >= effectiveTotalPages) return;
    onPageChange(Math.min(effectiveTotalPages, targetPage + 1));
  }, [effectiveTotalPages, errorMsg, onPageChange, targetPage]);

  const commitPageJump = useCallback(() => {
    const parsed = Number.parseInt(pageDraft.trim(), 10);
    setEditingPage(false);
    if (!Number.isFinite(parsed)) {
      setPageDraft(String(targetPage));
      return;
    }
    const clamped = Math.max(1, Math.min(effectiveTotalPages, parsed));
    setPageDraft(String(clamped));
    if (clamped !== targetPage) {
      onPageChange(clamped);
    }
  }, [effectiveTotalPages, onPageChange, pageDraft, targetPage]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !materialId || errorMsg) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.deltaY === 0 && e.deltaX === 0) return;

      // (c) Ctrl / Cmd + Wheel: local cursor-anchored zoom
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        e.stopPropagation();

        const rect = el.getBoundingClientRect();
        const mouseX = rect.width > 0 ? e.clientX - rect.left : el.clientWidth / 2;
        const mouseY = rect.height > 0 ? e.clientY - rect.top : el.clientHeight / 2;
        const contentW = Math.max(1, el.scrollWidth);
        const contentH = Math.max(1, el.scrollHeight);
        const relX = (el.scrollLeft + mouseX) / contentW;
        const relY = (el.scrollTop + mouseY) / contentH;
        const delta = e.deltaY < 0 ? 0.15 : -0.15;

        if (clampZoom(zoom+delta)===zoom) return;
        if(viewMode==="document"){
          const leaves=Array.from(el.querySelectorAll<HTMLElement>("[data-reader-page]"));
          const leaf=leaves.find(item=>item.getBoundingClientRect().bottom>=e.clientY) ?? leaves.at(-1);
          if(leaf){
            const box=leaf.getBoundingClientRect();
            zoomAnchor.current={page:leaf.dataset.readerPage!,fraction:zoomFraction(e.clientY,box),
              y:mouseY,x:mouseX,horizontal:relX,vertical:relY};
            setZoom(prev=>clampZoom(prev+delta));
            return;
          }
        }
        setZoom((prev) => clampZoom(prev + delta));

        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => {
            el.scrollLeft = Math.max(0, relX * el.scrollWidth - mouseX);
            el.scrollTop = Math.max(0, relY * el.scrollHeight - mouseY);
          });
        }
        return;
      }

      // (b) Normal wheel: quick page switching when unzoomed (scroll zoomed pages normally)
      if (zoom > 1.02 || viewMode === "document") return;

      e.preventDefault();
      const now = Date.now();
      if (now - lastWheelFlipAtRef.current < 160) return;
      lastWheelFlipAtRef.current = now;

      if (e.deltaY > 0) {
        if (targetPage < effectiveTotalPages) {
          onPageChange(Math.min(effectiveTotalPages, targetPage + 1));
        }
      } else if (e.deltaY < 0) {
        if (targetPage > 1) {
          onPageChange(Math.max(1, targetPage - 1));
        }
      }
    };

    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", handleWheel);
    };
  }, [effectiveTotalPages, errorMsg, materialId, onPageChange, targetPage, zoom, viewMode]);

  function handlePaneKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (editingPage) return;
    if (e.key === "ArrowLeft" || e.key === "PageUp") {
      e.preventDefault();
      goPrevPage();
    } else if (e.key === "ArrowRight" || e.key === "PageDown") {
      e.preventDefault();
      goNextPage();
    } else if ((e.ctrlKey || e.metaKey) && (e.key === "=" || e.key === "+")) {
      e.preventDefault();
      setZoom((z) => clampZoom(z + 0.15));
    } else if ((e.ctrlKey || e.metaKey) && e.key === "-") {
      e.preventDefault();
      setZoom((z) => clampZoom(z - 0.15));
    } else if ((e.ctrlKey || e.metaKey) && e.key === "0") {
      e.preventDefault();
      setZoom(1.0);
    }
  }

  function handleViewportMouseDown(e: ReactMouseEvent<HTMLDivElement>) {
    if (e.button !== 0 || loading || errorMsg) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, a") || (tools.mode !== "平移" && target?.closest(".pdf-surface"))) return;

    const el = containerRef.current;
    if (!el) return;

    const hasOverflow =
      el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2;
    if (zoom <= 1.02 && !hasOverflow) return;

    e.preventDefault();
    panCleanupRef.current?.();

    const startX = e.clientX;
    const startY = e.clientY;
    const startScrollLeft = el.scrollLeft;
    const startScrollTop = el.scrollTop;
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;

    setIsPanning(true);
    document.body.style.cursor = "grabbing";
    document.body.style.userSelect = "none";

    const handleMouseMove = (ev: MouseEvent) => {
      el.scrollLeft = startScrollLeft - (ev.clientX - startX);
      el.scrollTop = startScrollTop - (ev.clientY - startY);
    };

    const cleanup = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", cleanup);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      setIsPanning(false);
      panCleanupRef.current = null;
    };

    panCleanupRef.current = cleanup;
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", cleanup);
  }

  if (!material) {
    return (
      <div className="stage flex h-full flex-col items-center justify-center p-6 text-center text-ink-500">
        <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-xl border border-line bg-paper/85 shadow-card">
          <FileText className="h-7 w-7 text-ink-300" />
        </div>
        <p className="font-serif text-[16px] font-semibold text-ink-800">在这里阅读课程资料</p>
        <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-ink-500">
          从左侧导入文件夹，或选择一份已有资料。<br />支持阅读 Markdown 笔记和预览课件。
        </p>
      </div>
    );
  }

  const isSlideMode = viewMode === "slide";

  return (
    <div
      tabIndex={0}
      onKeyDown={handlePaneKeyDown}
      className="flex h-full flex-col bg-stage focus:outline-none"
      data-testid="pdf-preview-pane"
    >
      <div className="pdf-bar relative z-20 flex shrink-0 items-center gap-1 border-b border-line bg-paper px-2 py-1">
        <span className="bar-label max-w-24 truncate text-xs font-medium text-ink-700" title={material.filename}>{material.filename}</span>
        {pdfDoc && <PdfTools crop={onCrop ? ()=>{
          const draft=tools.draft;
          if(!draft || draft.id || draft.quote || draft.rotation!==rotation)return false;
          const canvas=isSlideMode ? (draft.page===targetPage ? canvasRef.current : null)
            : containerRef.current?.querySelector<HTMLCanvasElement>('[data-reader-page="'+draft.page+'"] canvas');
          if(!canvas || !canvas.width)return false;
          const [x,y,w,h]=draft.rects[0];
          const image=document.createElement("canvas");
          image.width=Math.max(1,Math.round(w*canvas.width));image.height=Math.max(1,Math.round(h*canvas.height));
          image.getContext("2d")!.drawImage(canvas,x*canvas.width,y*canvas.height,w*canvas.width,h*canvas.height,
            0,0,image.width,image.height);
          const data=image.toDataURL("image/png").split(",")[1];
          if(!data)return false;
          onCrop(new File([Uint8Array.from(atob(data),ch=>ch.charCodeAt(0))],"选区.png",{type:"image/png"}),draft.page);
          return true;
        }:undefined} collect={onCollect} excerpt={onExcerpt} doc={pdfDoc} tools={tools} offline={offline} go={onPageChange} />}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="pdf-view-mode-toggle"
            title={isSlideMode ? "切换为连续文档滚动视图" : "切换为演示文稿居舞台视图"}
            onClick={() => setViewMode((m) => (m === "slide" ? "document" : "slide"))}
            className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-xs font-medium transition ${
              isSlideMode
                ? "border-clay-200 bg-clay-50 text-clay-700 hover:bg-clay-100/70"
                : "border-line-strong bg-raised text-ink-700 shadow-card hover:bg-sunken hover:text-ink-900"
            }`}
          >
            {isSlideMode ? <MonitorPlay className="h-3.5 w-3.5" /> : <ScrollText className="h-3.5 w-3.5" />}
            <span className="bar-label">{isSlideMode ? "幻灯舞台" : "文档视图"}</span>
          </button>

          <div className="inline-flex h-7 items-center rounded border border-line-strong bg-raised shadow-card">
            <button
              type="button"
              data-testid="pdf-zoom-out"
              aria-label="缩小"
              onClick={() => setZoom((z) => clampZoom(z - 0.15))}
              className="flex h-full items-center px-1.5 text-ink-600 transition hover:bg-sunken hover:text-ink-900"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="pdf-zoom-reset"
              title="点击重置为 100%"
              onClick={() => setZoom(1.0)}
              className="flex h-full items-center border-x border-line px-2 font-mono text-[11px] font-medium tabular-nums text-ink-700 transition hover:bg-sunken hover:text-ink-900"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              data-testid="pdf-zoom-in"
              aria-label="放大"
              onClick={() => setZoom((z) => clampZoom(z + 0.15))}
              className="flex h-full items-center px-1.5 text-ink-600 transition hover:bg-sunken hover:text-ink-900"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          {onOpenRawFile && (
            <button
              type="button"
              title="用系统默认程序打开原件" data-testid="open-raw-file-btn"
              onClick={() => onOpenRawFile(material)}
              className="btn-secondary btn-sm !h-7 !px-2.5 !text-xs"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span className="sr-only">用系统默认程序打开原件</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Stage with Left/Right Edge Hit Zones & Bottom-Center Quick-Jump Pager */}
      <div
        className={`relative flex-1 overflow-hidden transition-colors ${
          isSlideMode && !errorMsg ? "bg-ink-900" : "stage"
        }`}
      >
        <div
          ref={containerRef}
          data-testid="pdf-scroll-viewport"
          onScroll={e => {
            const key = storageKey + ":scroll:" + targetPage;
            if (storageKey && restored.current === key) {
              savePreference(key, [e.currentTarget.scrollLeft, e.currentTarget.scrollTop]);
            }
          }}
          data-panning={isPanning ? "true" : "false"}
          onMouseDown={handleViewportMouseDown}
          className={`flex h-full w-full overflow-auto px-6 py-5 pb-16 ${
            isPanning ? "cursor-grabbing select-none" : zoom > 1.02 ? "cursor-grab" : ""
          }`}
        >
          {loading && (
            <div className={`m-auto py-12 text-center text-sm ${isSlideMode ? "text-ink-300" : "text-ink-500"}`}>
              正在加载本地预览...
            </div>
          )}

          {!loading && errorMsg && (
            <div
              data-testid="pdf-preview-error"
              className="mx-auto mt-6 max-w-md rounded-lg border border-cinnabar-200 bg-cinnabar-50 p-4 text-sm text-cinnabar-700 shadow-card"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-cinnabar-600" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-cinnabar-700">预览 PDF 加载失败</p>
                  <p className="mt-1 break-words text-xs leading-relaxed text-cinnabar-600">{errorMsg}</p>
                </div>
              </div>
              <div className="mt-3.5 flex items-center gap-2">
                {onRetryConvert && (
                  <button
                    type="button"
                    data-testid="retry-preview-btn"
                    disabled={regenerating}
                    onClick={() => onRetryConvert(material)}
                    className="btn-danger btn-sm !h-8 !text-xs"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${regenerating ? "animate-spin" : ""}`} />
                    {regenerating ? "正在重新转换..." : "重试转预览"}
                  </button>
                )}
                {onOpenRawFile && (
                  <button
                    type="button"
                    onClick={() => onOpenRawFile(material)}
                    className="btn-secondary btn-sm !h-8 !border-cinnabar-200 !text-xs !text-cinnabar-700 hover:!bg-cinnabar-100/50"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span className="sr-only">用系统默认程序打开原件</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {!loading && !errorMsg && pdfDoc && !isSlideMode &&
            <ContinuousPdf jumpKey={citationJumpKey} highlight={jumpHighlight} scroll={containerRef} doc={pdfDoc} width={Math.max(180,containerSize.width-48)}
              zoom={zoom} tools={tools} canEdit={!offline && tools.canWrite} page={targetPage} go={onPageChange}/>}
          {!loading && !errorMsg && (!pdfDoc || isSlideMode) && (
            <div className="m-auto flex shrink-0 flex-col items-center">
              <div className="pdf-surface relative">
              <canvas
                ref={canvasRef}
                onDoubleClick={() => {
                  if (zoom > 1.02) setZoom(1.0);
                }}
                className={`block transition-shadow duration-300 ${
                  isSlideMode
                    ? "rounded-[3px] bg-sheet shadow-float ring-1 ring-paper/15"
                    : "sheet"
                } ${
                  jumpHighlight
                    ? isSlideMode
                      ? "ring-2 ring-clay-400 ring-offset-4 ring-offset-ink-900"
                      : "ring-2 ring-clay-300 ring-offset-4 ring-offset-stage"
                    : ""
                }`}
              />
              <PageOverlay tools={tools} canEdit={!offline && tools.canWrite} />
              </div>
              <span
                className={`mt-2 font-mono text-2xs tabular-nums ${
                  isSlideMode ? "text-ink-300/80" : "text-ink-400"
                }`}
              >
                P{targetPage} / {effectiveTotalPages}
              </span>
            </div>
          )}
        </div>

        {/* (a) Left & Right Edge Click Zones for Previous / Next Page */}
        {!loading && !errorMsg && (!pdfDoc || tools.mode === "平移") && (
          <>
            <button
              type="button"
              data-testid="pdf-edge-prev"
              aria-label="点击左侧边缘上一页"
              disabled={targetPage <= 1}
              onClick={goPrevPage}
              className={`group absolute left-0 z-10 flex items-center justify-start pl-2 focus:outline-none disabled:pointer-events-none ${
                zoom > 1.02
                  ? "top-1/2 h-12 w-10 -translate-y-1/2"
                  : "inset-y-0 w-[12%] min-w-[44px] max-w-[84px]"
              }`}
            >
              <span className="flex h-10 w-8 items-center justify-center rounded-full bg-ink-900/55 text-paper opacity-0 shadow-card backdrop-blur-xs transition-opacity group-hover:opacity-100">
                <ChevronLeft className="h-5 w-5" />
              </span>
            </button>

            <button
              type="button"
              data-testid="pdf-edge-next"
              aria-label="点击右侧边缘下一页"
              disabled={targetPage >= effectiveTotalPages}
              onClick={goNextPage}
              className={`group absolute right-0 z-10 flex items-center justify-end pr-2 focus:outline-none disabled:pointer-events-none ${
                zoom > 1.02
                  ? "top-1/2 h-12 w-10 -translate-y-1/2"
                  : "inset-y-0 w-[12%] min-w-[44px] max-w-[84px]"
              }`}
            >
              <span className="flex h-10 w-8 items-center justify-center rounded-full bg-ink-900/55 text-paper opacity-0 shadow-card backdrop-blur-xs transition-opacity group-hover:opacity-100">
                <ChevronRight className="h-5 w-5" />
              </span>
            </button>
          </>
        )}

        {/* (e) Bottom-Center Floating Page Indicator with Double-Click Quick Jump */}
        {!errorMsg && (
          <div
            data-testid="pdf-bottom-pager"
            className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full border border-line-strong bg-raised/95 px-2.5 py-1 text-xs text-ink-700 shadow-float backdrop-blur-sm"
          >
            <button
              type="button"
              aria-label="上一页"
              disabled={targetPage <= 1}
              onClick={goPrevPage}
              className="rounded-full p-1 text-ink-600 transition hover:bg-sunken hover:text-ink-900 disabled:opacity-35"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>

            {editingPage ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  commitPageJump();
                }}
                className="flex items-center gap-1 px-1"
              >
                <input
                  ref={jumpInputRef}
                  data-testid="pdf-page-jump-input"
                  type="number"
                  min={1}
                  max={effectiveTotalPages}
                  value={pageDraft}
                  onChange={(e) => setPageDraft(e.target.value)}
                  onBlur={commitPageJump}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setPageDraft(String(targetPage));
                      setEditingPage(false);
                    }
                  }}
                  className="w-12 rounded border border-clay-400 bg-sheet px-1.5 py-0.5 text-center font-mono text-xs font-semibold tabular-nums text-ink-900 shadow-focus focus:outline-none"
                />
                <span className="font-mono text-[11px] tabular-nums text-ink-500">/ {effectiveTotalPages}</span>
              </form>
            ) : (
              <button
                type="button"
                data-testid="pdf-page-jump-trigger"
                title="双击快速跳转到指定页"
                onDoubleClick={() => {
                  setPageDraft(String(targetPage));
                  setEditingPage(true);
                }}
                className="cursor-text select-none rounded-full px-2 py-0.5 font-mono text-xs font-medium tabular-nums text-ink-700 transition hover:bg-sunken hover:text-ink-900"
              >
                <strong data-testid="pdf-current-page" className="text-ink-900">{targetPage}</strong> / {effectiveTotalPages}
              </button>
            )}

            <button
              type="button"
              aria-label="下一页"
              disabled={targetPage >= effectiveTotalPages}
              onClick={goNextPage}
              className="rounded-full p-1 text-ink-600 transition hover:bg-sunken hover:text-ink-900 disabled:opacity-35"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
