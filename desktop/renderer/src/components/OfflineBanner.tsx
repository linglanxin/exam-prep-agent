import { RefreshCw, WifiOff } from "lucide-react";

interface OfflineBannerProps {
  onRetryOnline: () => void;
}

export function OfflineBanner({ onRetryOnline }: OfflineBannerProps) {
  return (
    <div
      data-testid="offline-banner"
      className="flex items-center justify-between gap-4 border-b border-slate-300 bg-slate-800 px-5 py-2 text-sm text-slate-100"
    >
      <div className="flex items-center gap-2.5">
        <WifiOff className="h-4 w-4 shrink-0 text-amber-400" />
        <span>
          <strong>离线只读模式（7 天本地登录缓存有效）：</strong>
          可正常翻看本地 PDF 课件、做客观题本地判分并查看已缓存解析；新文件上传与 AI 联网答疑已暂停。
        </span>
      </div>
      <button
        type="button"
        onClick={onRetryOnline}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-500 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-slate-700"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        重连云端
      </button>
    </div>
  );
}
