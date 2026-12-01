import { KeyRound, Sparkles } from "lucide-react";

interface ApiKeyBannerProps {
  onOpenSettings: () => void;
}

export function ApiKeyBanner({ onOpenSettings }: ApiKeyBannerProps) {
  return (
    <div
      data-testid="api-key-banner"
      className="flex items-center justify-between gap-4 border-b border-amber-200 bg-amber-50 px-5 py-2.5 text-sm text-amber-900"
    >
      <div className="flex items-center gap-2.5">
        <Sparkles className="h-4 w-4 shrink-0 text-amber-600" />
        <span>
          <strong>模式 B 已就绪（未配置模型 API Key）：</strong>
          你可免费导入本地课件、使用检索与「一键复制打包提示词」，配置任意供应商 Key 后即可开启站内 AI 助教与智能批改。
        </span>
      </div>
      <button
        type="button"
        onClick={onOpenSettings}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-amber-600 px-3 py-1 text-xs font-medium text-white shadow-sm transition hover:bg-amber-700"
      >
        <KeyRound className="h-3.5 w-3.5" />
        配置 API Key
      </button>
    </div>
  );
}
