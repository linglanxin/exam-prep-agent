import { CheckCircle2, KeyRound, Save } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { ApiClientError, api } from "@/lib/api";
import type { LLMProvider, LLMSettings } from "@/lib/types";

interface SettingsProps {
  offlineMode: boolean;
  onSettingsUpdated: (settings: LLMSettings) => void;
}

const PROVIDER_PRESETS: Record<
  LLMProvider,
  { label: string; baseUrl: string; fastModel: string; reasoningModel: string; webSearch: boolean }
> = {
  deepseek: {
    label: "DeepSeek（默认推荐）",
    baseUrl: "https://api.deepseek.com",
    fastModel: "deepseek-flash",
    reasoningModel: "deepseek-v4-pro",
    webSearch: true,
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    fastModel: "gpt-4o-mini",
    reasoningModel: "gpt-4o",
    webSearch: false,
  },
  anthropic: {
    label: "Anthropic Claude",
    baseUrl: "https://api.anthropic.com",
    fastModel: "claude-3-5-haiku-latest",
    reasoningModel: "claude-3-7-sonnet-latest",
    webSearch: false,
  },
  gemini: {
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com",
    fastModel: "gemini-2.5-flash",
    reasoningModel: "gemini-2.5-pro",
    webSearch: true,
  },
  custom_openai: {
    label: "自定义 OpenAI 兼容中转站",
    baseUrl: "",
    fastModel: "",
    reasoningModel: "",
    webSearch: false,
  },
};

export function Settings({ offlineMode, onSettingsUpdated }: SettingsProps) {
  const [provider, setProvider] = useState<LLMProvider>("deepseek");
  const [apiKey, setApiKey] = useState("");
  const [maskedKey, setMaskedKey] = useState<string | null>(null);
  const [baseUrl, setBaseUrl] = useState(PROVIDER_PRESETS.deepseek.baseUrl);
  const [fastModel, setFastModel] = useState(PROVIDER_PRESETS.deepseek.fastModel);
  const [reasoningModel, setReasoningModel] = useState(PROVIDER_PRESETS.deepseek.reasoningModel);
  const [supportsWebSearch, setSupportsWebSearch] = useState(true);
  const [testConnection, setTestConnection] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    void api
      .getLLMSettings()
      .then((s) => {
        setProvider(s.provider);
        setBaseUrl(s.base_url);
        setFastModel(s.fast_model);
        setReasoningModel(s.reasoning_model);
        setSupportsWebSearch(s.supports_web_search);
        setMaskedKey(s.api_key_masked);
      })
      .catch(() => {});
  }, []);

  function handleProviderChange(next: LLMProvider) {
    setProvider(next);
    const p = PROVIDER_PRESETS[next];
    setBaseUrl(p.baseUrl);
    setFastModel(p.fastModel);
    setReasoningModel(p.reasoningModel);
    setSupportsWebSearch(p.webSearch);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await api.saveLLMSettings({
        provider,
        api_key: apiKey.trim() || undefined,
        base_url: baseUrl.trim(),
        fast_model: fastModel.trim(),
        reasoning_model: reasoningModel.trim(),
        supports_web_search: supportsWebSearch,
        test_connection: !offlineMode && testConnection && Boolean(apiKey.trim()),
      });
      setMaskedKey(res.api_key_masked);
      setApiKey("");
      onSettingsUpdated(res);
      setNotice({
        type: "ok",
        text: res.connected ? "连通性测试通过，密钥已 Fernet 加密保存在本机。" : "配置已保存（本机加密存储）。",
      });
    } catch (err: unknown) {
      let detail = "保存失败：未知错误";
      if (err instanceof ApiClientError) {
        detail = `保存失败 [${err.errorCode} / HTTP ${err.status}]：${err.message}`;
      } else if (err instanceof Error) {
        detail = `保存失败：${err.message}（若提示连接失败，请确认本地后端服务已启动，并查看用户目录下的 local_agent.log）`;
      }
      setNotice({ type: "err", text: detail });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl p-8">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-5 flex items-center gap-2.5">
          <KeyRound className="h-5 w-5 text-indigo-600" />
          <div>
            <h2 className="text-lg font-bold text-slate-900">模型供应商与 BYOK 密钥设置</h2>
            <p className="text-xs text-slate-500">
              API Key 仅使用 Fernet 加密保存在本地硬盘，绝不上传云端；未填 Key 也可使用模式 B。
            </p>
          </div>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">API 供应商</label>
            <select
              value={provider}
              onChange={(e) => handleProviderChange(e.target.value as LLMProvider)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {(Object.keys(PROVIDER_PRESETS) as LLMProvider[]).map((k) => (
                <option key={k} value={k}>
                  {PROVIDER_PRESETS[k].label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              API Key {maskedKey ? `（当前已存：${maskedKey}）` : "（留空则保持模式 B）"}
            </label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">轻量分类模型</label>
              <input
                type="text"
                value={fastModel}
                onChange={(e) => setFastModel(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">主推理模型</label>
              <input
                type="text"
                value={reasoningModel}
                onChange={(e) => setReasoningModel(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Base URL（中转站必填）</label>
            <input
              type="text"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.deepseek.com"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={supportsWebSearch}
                onChange={(e) => setSupportsWebSearch(e.target.checked)}
              />
              当前供应商支持联网搜索核实
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={testConnection}
                disabled={offlineMode}
                onChange={(e) => setTestConnection(e.target.checked)}
              />
              保存前测试连通性
            </label>
          </div>

          {notice && (
            <div
              className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs ${
                notice.type === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
              }`}
            >
              {notice.type === "ok" && <CheckCircle2 className="h-4 w-4 shrink-0" />}
              <span>{notice.text}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {saving ? "保存中..." : "保存本机配置"}
          </button>
        </form>
      </div>
    </div>
  );
}
