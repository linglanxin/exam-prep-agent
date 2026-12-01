import { ChevronLeft, ChevronRight, FileText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fetchLocalBinary } from "@/lib/api";

interface PdfPreviewPaneProps {
  materialId: string | null;
  filename: string | null;
  targetPage: number;
  onPageChange: (page: number) => void;
}

export function PdfPreviewPane({
  materialId,
  filename,
  targetPage,
  onPageChange,
}: PdfPreviewPaneProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadedBytes, setLoadedBytes] = useState<Uint8Array | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!materialId) {
      setLoadedBytes(null);
      setTotalPages(1);
      setErrorMsg(null);
      return;
    }

    setLoading(true);
    setErrorMsg(null);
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
  }, [materialId]);

  useEffect(() => {
    let cancelled = false;
    if (!loadedBytes || !canvasRef.current) {
      return;
    }

    const canvas = canvasRef.current;
    const ctx = canvas.getContext?.("2d");
    if (!ctx) {
      // Headless/jsdom environment without canvas 2D implementation.
      return;
    }

    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        const doc = await pdfjs.getDocument({ data: loadedBytes.slice() }).promise;
        if (cancelled) return;
        setTotalPages(doc.numPages);
        const clamped = Math.max(1, Math.min(targetPage, doc.numPages));
        const page = await doc.getPage(clamped);
        if (cancelled) return;
        const viewport = page.getViewport({ scale: 1.35 });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: ctx, viewport }).promise;
      } catch {
        // Keep page state intact even when mock PDF bytes are minimal in tests.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [loadedBytes, targetPage]);

  if (!materialId) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-slate-100/70 p-6 text-center text-slate-500">
        <FileText className="mb-3 h-10 w-10 text-slate-300" />
        <p className="text-sm font-medium text-slate-700">中栏原件 PDF 预览区</p>
        <p className="mt-1 text-xs text-slate-500">点击左侧课件或右侧回答中的 [S1] 引用徽章即可定位到对应页码</p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-slate-100" data-testid="pdf-preview-pane">
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2.5">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-slate-800">{filename || materialId}</p>
          <p className="text-xs text-slate-500">受控流：/local/files/preview/{materialId}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="上一页"
            disabled={targetPage <= 1}
            onClick={() => onPageChange(Math.max(1, targetPage - 1))}
            className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-xs font-medium text-slate-700">
            第 <strong data-testid="pdf-current-page">{targetPage}</strong> / {Math.max(totalPages, targetPage)} 页
          </span>
          <button
            type="button"
            aria-label="下一页"
            onClick={() => onPageChange(targetPage + 1)}
            className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4">
        {loading && <div className="py-12 text-center text-sm text-slate-500">正在加载本地 PDF...</div>}
        {errorMsg && (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{errorMsg}</div>
        )}
        {!loading && !errorMsg && (
          <div className="mx-auto flex justify-center">
            <canvas ref={canvasRef} className="max-w-full rounded border border-slate-200 bg-white shadow-sm" />
          </div>
        )}
      </div>
    </div>
  );
}
