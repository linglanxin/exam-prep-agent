import { AlertCircle, ChevronLeft, ChevronRight, ExternalLink, FileText, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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

let cachedWorkerBlobUrl: string | null = null;
let workerInitPromise: Promise<PdfjsRuntimePaths> | null = null;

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
  const [containerWidth, setContainerWidth] = useState<number>(640);
  const [totalPages, setTotalPages] = useState<number>(material?.page_count || 1);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadedBytes, setLoadedBytes] = useState<Uint8Array | null>(null);
  const [pdfDoc, setPdfDoc] = useState<import("pdfjs-dist").PDFDocumentProxy | null>(null);

  const materialId = material?.material_id ?? null;
  const materialStatus = material?.status ?? null;
  const materialPreviewError = material?.preview_error ?? null;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const applyWidth = () => {
      const w = el.clientWidth;
      if (w > 0) setContainerWidth(w);
    };
    applyWidth();

    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(applyWidth, 60);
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
        const availableWidth = Math.max(280, containerWidth - 32);
        const fitScale = Math.max(0.5, Math.min(availableWidth / baseViewport.width, 3.0));
        const viewport = page.getViewport({ scale: fitScale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, viewport.width, viewport.height);

        const task = page.render({ canvasContext: ctx, viewport });
        renderTask = task;
        await task.promise;
      } catch (err: unknown) {
        if (!cancelled && err && typeof err === "object" && (err as { name?: string }).name !== "RenderingCancelledException") {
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
  }, [pdfDoc, targetPage, containerWidth]);

  if (!material) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-slate-100/70 p-6 text-center text-slate-500">
        <FileText className="mb-3 h-10 w-10 text-slate-300" />
        <p className="text-sm font-medium text-slate-700">中栏原件 PDF 预览区</p>
        <p className="mt-1 text-xs text-slate-500">点击或双击左侧资料，或点击右侧回答中的 [S1] 引用徽章即可预览</p>
      </div>
    );
  }

  const effectiveTotalPages = Math.max(totalPages, material.page_count || 0, targetPage);

  return (
    <div className="flex h-full flex-col bg-slate-100" data-testid="pdf-preview-pane">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-800" title={material.filename}>
            {material.filename}
          </p>
          <p className="truncate text-[11px] text-slate-500">受控流：/local/files/preview/{material.material_id}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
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
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="上一页"
              disabled={targetPage <= 1 || Boolean(errorMsg)}
              onClick={() => onPageChange(Math.max(1, targetPage - 1))}
              className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-xs font-medium text-slate-700">
              第 <strong data-testid="pdf-current-page">{targetPage}</strong> / {Math.max(1, effectiveTotalPages)} 页
            </span>
            <button
              type="button"
              aria-label="下一页"
              disabled={Boolean(errorMsg) || (totalPages > 0 && targetPage >= totalPages)}
              onClick={() => onPageChange(Math.min(Math.max(totalPages, targetPage + 1), targetPage + 1))}
              className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      <div ref={containerRef} className="flex-1 overflow-auto p-4">
        {loading && <div className="py-12 text-center text-sm text-slate-500">正在加载本地 PDF...</div>}
        {!loading && errorMsg && (
          <div
            data-testid="pdf-preview-error"
            className="mx-auto max-w-md rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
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
          <div className="mx-auto flex justify-center">
            <canvas ref={canvasRef} className="block max-w-full rounded border border-slate-200 bg-white shadow-sm" />
          </div>
        )}
      </div>
    </div>
  );
}
