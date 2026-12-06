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
import { fetchLocalBinary, getRuntimeConfig } from "@/lib/api";
import type { MaterialItem } from "@/lib/types";

interface PdfPreviewPaneProps {
  material: MaterialItem | null;
  targetPage: number;
  previewVersion?: number;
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
  material,
  targetPage,
  previewVersion = 0,
  regenerating = false,
  onPageChange,
  onRetryConvert,
  onOpenRawFile,
}: PdfPreviewPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const jumpInputRef = useRef<HTMLInputElement | null>(null);
  const lastWheelFlipAtRef = useRef<number>(0);
  const panCleanupRef = useRef<(() => void) | null>(null);

  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 640,
    height: 600,
  });
  const [totalPages, setTotalPages] = useState<number>(material?.page_count || 1);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadedBytes, setLoadedBytes] = useState<Uint8Array | null>(null);
  const [pdfDoc, setPdfDoc] = useState<import("pdfjs-dist").PDFDocumentProxy | null>(null);
  const [zoom, setZoom] = useState<number>(1.0);
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<ViewerMode>(() =>
    isPresentationFilename(material?.filename) ? "slide" : "document"
  );
  const [editingPage, setEditingPage] = useState<boolean>(false);
  const [pageDraft, setPageDraft] = useState<string>(String(targetPage));

  const materialId = material?.material_id ?? null;
  const materialStatus = material?.status ?? null;
  const materialPreviewError = material?.preview_error ?? null;
  const materialFilename = material?.filename ?? null;

  useEffect(() => {
    setViewMode(isPresentationFilename(materialFilename) ? "slide" : "document");
    setZoom(1.0);
    setEditingPage(false);
    setIsPanning(false);
  }, [materialId, materialFilename]);

  useEffect(() => {
    const el = containerRef.current;
    if (el) {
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

    if (!loadedBytes || !canvasRef.current) {
      setPdfDoc(null);
      return;
    }

    const ctx = canvasRef.current.getContext?.("2d");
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

    if (!pdfDoc || !canvasRef.current) {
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

        const baseViewport = page.getViewport({ scale: 1 });
        const availW = Math.max(280, containerSize.width - 48);
        const availH = Math.max(240, containerSize.height - 92);
        const widthFit = availW / baseViewport.width;
        const heightFit = availH / baseViewport.height;
        const baseFitScale =
          viewMode === "slide"
            ? Math.max(0.35, Math.min(widthFit, heightFit, 3.0))
            : Math.max(0.5, Math.min(widthFit, 3.0));

        const displayScale = baseFitScale * zoom;
        const viewport = page.getViewport({ scale: displayScale });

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
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore cancellation race
        }
      }
    };
  }, [pdfDoc, targetPage, containerSize.width, containerSize.height, zoom, viewMode]);

  const effectiveTotalPages = Math.max(totalPages, material?.page_count || 0, targetPage, 1);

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
      if (zoom > 1.02) return;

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
  }, [effectiveTotalPages, errorMsg, materialId, onPageChange, targetPage, zoom]);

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
    if (target?.closest("button, input, a")) return;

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
      <div className="flex h-full flex-col items-center justify-center bg-slate-100/70 p-6 text-center text-slate-500">
        <FileText className="mb-3 h-10 w-10 text-slate-300" />
        <p className="text-sm font-medium text-slate-700">中栏原件 PPT / PDF 预览区</p>
        <p className="mt-1 text-xs text-slate-500">
          点击或双击左侧资料，或点击右侧回答中的 [S1] 引用徽章即可预览；支持左右边缘翻页、滚轮切页与 Ctrl+滚轮缩放
        </p>
      </div>
    );
  }

  const isSlideMode = viewMode === "slide";

  return (
    <div
      tabIndex={0}
      onKeyDown={handlePaneKeyDown}
      className="flex h-full flex-col bg-slate-100 focus:outline-none"
      data-testid="pdf-preview-pane"
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3.5 py-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-800" title={material.filename}>
            {material.filename}
          </p>
          <p className="truncate text-[11px] text-slate-400">
            左/右边缘点击或滚轮切页 · Ctrl+滚轮缩放 · 放大后按住左键拖拽移动 · 双击下方页码直达
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="pdf-view-mode-toggle"
            title={isSlideMode ? "切换为连续文档滚动视图" : "切换为演示文稿居舞台视图"}
            onClick={() => setViewMode((m) => (m === "slide" ? "document" : "slide"))}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition ${
              isSlideMode
                ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {isSlideMode ? <MonitorPlay className="h-3.5 w-3.5" /> : <ScrollText className="h-3.5 w-3.5" />}
            {isSlideMode ? "幻灯舞台" : "文档视图"}
          </button>

          <div className="flex items-center rounded-md border border-slate-200 bg-white">
            <button
              type="button"
              data-testid="pdf-zoom-out"
              aria-label="缩小"
              onClick={() => setZoom((z) => clampZoom(z - 0.15))}
              className="px-1.5 py-1 text-slate-600 hover:bg-slate-50"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="pdf-zoom-reset"
              title="点击重置为 100%"
              onClick={() => setZoom(1.0)}
              className="border-x border-slate-200 px-2 py-1 text-[11px] font-medium tabular-nums text-slate-700 hover:bg-slate-50"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              data-testid="pdf-zoom-in"
              aria-label="放大"
              onClick={() => setZoom((z) => clampZoom(z + 0.15))}
              className="px-1.5 py-1 text-slate-600 hover:bg-slate-50"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          {onOpenRawFile && (
            <button
              type="button"
              data-testid="open-raw-file-btn"
              onClick={() => onOpenRawFile(material)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              用系统默认程序打开原件
            </button>
          )}
        </div>
      </div>

      {/* Main Stage with Left/Right Edge Hit Zones & Bottom-Center Quick-Jump Pager */}
      <div
        className={`relative flex-1 overflow-hidden transition-colors ${
          isSlideMode && !errorMsg ? "bg-slate-900" : "bg-slate-100"
        }`}
      >
        <div
          ref={containerRef}
          data-testid="pdf-scroll-viewport"
          data-panning={isPanning ? "true" : "false"}
          onMouseDown={handleViewportMouseDown}
          className={`flex h-full w-full overflow-auto p-4 pb-16 ${
            isPanning ? "cursor-grabbing select-none" : zoom > 1.02 ? "cursor-grab" : ""
          }`}
        >
          {loading && (
            <div className={`py-12 text-center text-sm ${isSlideMode ? "text-slate-300" : "text-slate-500"}`}>
              正在加载本地预览...
            </div>
          )}

          {!loading && errorMsg && (
            <div
              data-testid="pdf-preview-error"
              className="mx-auto mt-6 max-w-md rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">预览 PDF 加载失败</p>
                  <p className="mt-1 break-words text-xs leading-relaxed text-red-600">{errorMsg}</p>
                </div>
              </div>
              <div className="mt-3 flex items-center gap-2">
                {onRetryConvert && (
                  <button
                    type="button"
                    data-testid="retry-preview-btn"
                    disabled={regenerating}
                    onClick={() => onRetryConvert(material)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${regenerating ? "animate-spin" : ""}`} />
                    {regenerating ? "正在重新转换..." : "重试转预览"}
                  </button>
                )}
                {onOpenRawFile && (
                  <button
                    type="button"
                    onClick={() => onOpenRawFile(material)}
                    className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    用系统默认程序打开原件
                  </button>
                )}
              </div>
            </div>
          )}

          {!loading && !errorMsg && (
            <div className="m-auto flex shrink-0 justify-center">
              <canvas
                ref={canvasRef}
                onDoubleClick={() => {
                  if (zoom > 1.02) setZoom(1.0);
                }}
                className={`block rounded bg-white ${
                  isSlideMode
                    ? "shadow-2xl ring-1 ring-white/15"
                    : "border border-slate-200 shadow-sm"
                }`}
              />
            </div>
          )}
        </div>

        {/* (a) Left & Right Edge Click Zones for Previous / Next Page */}
        {!loading && !errorMsg && (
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
              <span className="flex h-10 w-8 items-center justify-center rounded-full bg-slate-900/45 text-white opacity-0 shadow-sm backdrop-blur-xs transition-opacity group-hover:opacity-100">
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
              <span className="flex h-10 w-8 items-center justify-center rounded-full bg-slate-900/45 text-white opacity-0 shadow-sm backdrop-blur-xs transition-opacity group-hover:opacity-100">
                <ChevronRight className="h-5 w-5" />
              </span>
            </button>
          </>
        )}

        {/* (e) Bottom-Center Floating Page Indicator with Double-Click Quick Jump */}
        {!errorMsg && (
          <div
            data-testid="pdf-bottom-pager"
            className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/95 px-2.5 py-1 text-xs text-slate-700 shadow-lg backdrop-blur-sm"
          >
            <button
              type="button"
              aria-label="上一页"
              disabled={targetPage <= 1}
              onClick={goPrevPage}
              className="rounded-full p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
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
                  className="w-12 rounded border border-indigo-400 bg-white px-1.5 py-0.5 text-center text-xs font-semibold tabular-nums text-slate-900 focus:outline-none"
                />
                <span className="text-[11px] tabular-nums text-slate-500">/ {effectiveTotalPages}</span>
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
                className="cursor-text select-none rounded-full px-2 py-0.5 text-xs font-medium tabular-nums text-slate-700 hover:bg-slate-100"
              >
                <strong data-testid="pdf-current-page">{targetPage}</strong> / {effectiveTotalPages}
              </button>
            )}

            <button
              type="button"
              aria-label="下一页"
              disabled={targetPage >= effectiveTotalPages}
              onClick={goNextPage}
              className="rounded-full p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
