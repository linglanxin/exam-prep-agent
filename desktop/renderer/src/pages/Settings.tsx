import {ClientSettings} from "@/components/ClientSettings";
import {ExternalConnections} from "@/components/ExternalConnections";
import { AlertCircle, CheckCircle2, Eye, EyeOff, Globe, KeyRound, Lock, Save } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { ApiClientError, api } from "@/lib/api";
import type { LLMProvider, LLMSettings } from "@/lib/types";

interface SettingsProps {
  offlineMode: boolean;
  onSettingsUpdated: (settings: LLMSettings) => void;
}

const PROVIDER_PRESETS: Record<
  LLMProvider,
  {
    label: string;
    shortName: string;
    tagline: string;
    baseUrl: string;
    fastModel: string;
    reasoningModel: string;
    recommended?: boolean;
  }
> = {
  deepseek: {
    label: "DeepSeek（默认推荐）",
    shortName: "DeepSeek",
    tagline: "默认文字问答",
    baseUrl: "https://api.deepseek.com",
    fastModel: "deepseek-flash",
    reasoningModel: "deepseek-v4-pro",
    recommended: true,
  },
  openai: {
    label: "OpenAI",
    shortName: "OpenAI",
    tagline: "GPT-4o 系列",
    baseUrl: "https://api.openai.com/v1",
    fastModel: "gpt-4o-mini",
    reasoningModel: "gpt-4o",
  },
  anthropic: {
    label: "Anthropic Claude",
    shortName: "Claude",
    tagline: "长文推理稳定",
    baseUrl: "https://api.anthropic.com",
    fastModel: "claude-3-5-haiku-latest",
    reasoningModel: "claude-3-7-sonnet-latest",
  },
  gemini: {
    label: "Google Gemini",
    shortName: "Gemini",
    tagline: "文字问答",
    baseUrl: "https://generativelanguage.googleapis.com",
    fastModel: "gemini-2.5-flash",
    reasoningModel: "gemini-2.5-pro",
  },
  custom_openai: {
    label: "自定义 OpenAI 兼容中转站",
    shortName: "自定义中转",
    tagline: "OpenAI 兼容",
    baseUrl: "",
    fastModel: "",
    reasoningModel: "",
  },
};

export function Settings({ offlineMode, onSettingsUpdated }: SettingsProps) {
  const [provider, setProvider] = useState<LLMProvider>("deepseek");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [maskedKey, setMaskedKey] = useState<string | null>(null);
  const [baseUrl, setBaseUrl] = useState(PROVIDER_PRESETS.deepseek.baseUrl);
  const [fastModel, setFastModel] = useState(PROVIDER_PRESETS.deepseek.fastModel);
  const [reasoningModel, setReasoningModel] = useState(PROVIDER_PRESETS.deepseek.reasoningModel);
  const [supportsWebSearch, setSupportsWebSearch] = useState(false);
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
    setApiKey(""); setMaskedKey(null);
    const p = PROVIDER_PRESETS[next];
    setBaseUrl(p.baseUrl);
    setFastModel(p.fastModel);
    setReasoningModel(p.reasoningModel);
    setSupportsWebSearch(false);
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
      setSupportsWebSearch(res.supports_web_search);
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
    <div className="mx-auto max-w-[880px] space-y-6 px-8 py-8">
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-serif text-[26px] font-semibold tracking-tight text-ink-900">
            模型供应商与 BYOK 密钥设置
          </h1>
          <p className="mt-1 text-sm text-ink-500">
            自由配置个人 API 供应商；未填 Key 仍可使用本地资料整理与模式 B 一键打包提示词。
          </p>
        </div>
        <span className="pill border-line bg-paper text-ink-600">
          <KeyRound className="h-3 w-3 text-clay-500" />
          {maskedKey ? `已存密钥 ${maskedKey}` : "当前：模式 B（无 Key）"}
        </span>
      </header>


      {/* 5-Column Provider Selector Tiles */}
      <section aria-label="选择 API 供应商">
        <p className="label">选择 API 供应商</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {(Object.keys(PROVIDER_PRESETS) as LLMProvider[]).map((key) => {
            const preset = PROVIDER_PRESETS[key];
            const isSelected = provider === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => handleProviderChange(key)}
                className={`card relative flex cursor-pointer flex-col items-center justify-center gap-1.5 p-3.5 text-center text-[13px] transition duration-150 ease-soft ${
                  isSelected
                    ? "border-clay-400 bg-clay-50 text-ink-900 shadow-focus"
                    : "text-ink-700 hover:border-line-strong hover:bg-raised"
                }`}
              >
                {preset.recommended && (
                  <span className="pill h-5 border-clay-500 bg-clay-500 px-2 text-[10px] text-white">默认</span>
                )}
                <span className="font-semibold text-ink-900">{preset.shortName}</span>
                <span className="text-2xs text-ink-500">{preset.tagline}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Configuration Form Card */}
      <form onSubmit={handleSave} className="card space-y-5 p-6">
        <div>
          <label className="label" htmlFor="settings-api-key">
            API Key {maskedKey ? `（已保存：${maskedKey}，留空保持不变）` : "（留空则保持模式 B）"}
          </label>
          <div className="relative">
            <input
              id="settings-api-key"
              type={showKey ? "text" : "password"}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-..."
              className="input pr-10 font-mono text-[13px]"
            />
            <button
              type="button"
              onClick={() => setShowKey((prev) => !prev)}
              aria-label={showKey ? "隐藏 API Key" : "显示 API Key"}
              className="icon-btn absolute right-1 top-1"
            >
              {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <p className="hint flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 shrink-0 text-ink-400" />
            <span>密钥在本机加密保存，仅用于所选 API。切换供应商或地址时请重新填写。</span>
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="settings-fast-model">
              轻量分类模型
            </label>
            <input
              id="settings-fast-model"
              type="text"
              value={fastModel}
              onChange={(e) => setFastModel(e.target.value)}
              placeholder="deepseek-flash"
              className="input font-mono text-[13px]"
            />
            <p className="hint">用于课件四分类、章节挂载与日常轻量任务</p>
          </div>
          <div>
            <label className="label" htmlFor="settings-reasoning-model">
              主推理模型
            </label>
            <input
              id="settings-reasoning-model"
              type="text"
              value={reasoningModel}
              onChange={(e) => setReasoningModel(e.target.value)}
              placeholder="deepseek-v4-pro"
              className="input font-mono text-[13px]"
            />
            <p className="hint">用于概念问答、定理推演与真题解析批改</p>
          </div>
        </div>

        <div>
          <label className="label" htmlFor="settings-base-url">
            Base URL（中转站必填）
          </label>
          <input
            id="settings-base-url"
            type="text"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.deepseek.com"
            className="input font-mono text-[13px]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-canvas px-4 py-3 text-[13px] text-ink-700">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              disabled checked={supportsWebSearch}
              onChange={(e) => setSupportsWebSearch(e.target.checked)}
              className="h-4 w-4 rounded accent-clay-500"
            />
            <Globe className="h-3.5 w-3.5 text-ink-500" />
            <span>{supportsWebSearch ? "可授权联网核实" : "未接入可验证的搜索渠道"}</span>
          </label>

          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={testConnection}
              disabled={offlineMode}
              onChange={(e) => setTestConnection(e.target.checked)}
              className="h-4 w-4 rounded accent-clay-500"
            />
            <span>保存前测试连通性</span>
          </label>
        </div>

        {notice && (
          <div
            className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs leading-relaxed ${
              notice.type === "ok"
                ? "border-sage-200 bg-sage-50 text-sage-700"
                : "border-cinnabar-100 bg-cinnabar-50 text-cinnabar-600"
            }`}
          >
            {notice.type === "ok" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-sage-600" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-cinnabar-500" />
            )}
            <span>{notice.text}</span>
          </div>
        )}

        <div className="flex items-center justify-end border-t border-line-soft pt-4">
          <button type="submit" disabled={saving} className="btn-primary">
            <Save className="h-4 w-4" />
            {saving ? "保存中..." : "保存本机配置"}
          </button>
        </div>
      </form>
      <details className="card space-y-4 p-4">
        <summary className="cursor-pointer font-medium text-ink-800">高级设置 · Codex 登录与外部工具连接</summary>
        <ClientSettings offline={offlineMode} />
        <ExternalConnections offline={offlineMode} />
      </details>
    </div>
  );
}
