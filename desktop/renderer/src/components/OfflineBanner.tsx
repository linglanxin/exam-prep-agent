import { RefreshCw, WifiOff } from "lucide-react";

interface OfflineBannerProps {
  onRetryOnline: () => void;
}

export function OfflineBanner({ onRetryOnline }: OfflineBannerProps) {
  return (
    <div
      data-testid="offline-banner"
      className="flex min-h-[38px] shrink-0 items-center justify-between gap-4 border-b border-ink-800 bg-ink-900 px-5 py-1.5 text-[13px] text-paper"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <WifiOff className="h-4 w-4 shrink-0 text-ochre-400" />
        <span className="truncate">
          <strong className="font-semibold text-ochre-200">离线只读模式（7 天本地登录缓存有效）：</strong>
          <span className="text-paper/90">
            可正常翻看本地 PDF 课件、做客观题本地判分并查看已缓存解析；新文件上传与 AI 联网答疑已暂停。
          </span>
        </span>
      </div>
      <button
        type="button"
        onClick={onRetryOnline}
        className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-ink-600 bg-ink-800 px-2.5 text-xs font-medium text-paper transition duration-150 ease-soft hover:border-ochre-400 hover:text-ochre-200"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        重连云端
      </button>
    </div>
  );
}
