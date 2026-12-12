import { KeyRound, X } from "lucide-react";

interface ApiKeyBannerProps {
  onOpenSettings: () => void;
  onDismiss?: () => void;
}

export function ApiKeyBanner({ onOpenSettings, onDismiss }: ApiKeyBannerProps) {
  return (
    <div
      data-testid="api-key-banner"
      className="flex min-h-[40px] shrink-0 items-center justify-between gap-4 border-b border-ochre-200 bg-ochre-50 px-5 py-1.5 text-[13px] text-ochre-700"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <KeyRound className="h-4 w-4 shrink-0 text-ochre-600" />
        <span className="truncate">
          <strong className="font-semibold text-ink-900">未配置 API Key</strong>
          <span className="text-ink-700">
             · 可导入资料、检索和复制提示词。配置后可直接提问和批改。
          </span>
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onOpenSettings}
          className="btn-ghost btn-sm !h-7 !px-2 !text-xs text-ochre-700"
        >
          <KeyRound className="h-3.5 w-3.5" />
          配置 API Key
        </button>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="收起提示条"
            className="icon-btn h-7 w-7 text-ochre-600 hover:bg-ochre-100 hover:text-ink-900"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
