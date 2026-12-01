import { BookOpen, Lock, Mail, ShieldCheck } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { ApiClientError, api, saveSessionCache, setAccessToken } from "@/lib/api";
import type { DesktopSession, RegisterConfig } from "@/lib/types";

interface LoginProps {
  onAuthenticated: (session: DesktopSession) => void;
}

export function Login({ onAuthenticated }: LoginProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [regConfig, setRegConfig] = useState<RegisterConfig>({
    require_invite_code: true,
    has_admin: true,
  });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [bootstrapToken, setBootstrapToken] = useState("");
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "error" | "success"; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    void api
      .getRegisterConfig()
      .then((cfg) => {
        if (active) {
          setRegConfig(cfg);
        }
      })
      .catch(() => {
        // Keep safe defaults (invite code required) if config endpoint unreachable.
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setFeedback(null);
    try {
      if (mode === "register") {
        await api.register({
          email: email.trim(),
          password,
          invite_code: regConfig.has_admin && regConfig.require_invite_code ? inviteCode.trim() : undefined,
          bootstrap_token: !regConfig.has_admin ? bootstrapToken.trim() : undefined,
        });
        setFeedback({ type: "success", text: "注册成功，正在自动登录..." });
        const refreshed = await api.getRegisterConfig().catch(() => regConfig);
        setRegConfig(refreshed);
      }

      const res = await api.login(email.trim(), password);
      const session: DesktopSession = {
        accessToken: res.access_token,
        expiresAt: res.expires_at,
        user: res.user,
      };
      setAccessToken(session.accessToken);
      await saveSessionCache(session);
      onAuthenticated(session);
    } catch (err: unknown) {
      const msg = err instanceof ApiClientError ? err.message : "连接云端服务失败，请检查网络或服务地址";
      setFeedback({ type: "error", text: msg });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white">
            <BookOpen className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">期末复习 AI 助教</h1>
            <p className="text-xs text-slate-500">本地课件 100% 留存本机 · 云端轻量账号协同</p>
          </div>
        </div>

        <div className="mb-5 grid grid-cols-2 rounded-lg bg-slate-100 p-1 text-sm font-medium">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setFeedback(null);
            }}
            className={`rounded-md py-1.5 transition ${
              mode === "login" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            账号登录
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("register");
              setFeedback(null);
            }}
            className={`rounded-md py-1.5 transition ${
              mode === "register" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {regConfig.has_admin ? "学生注册" : "激活管理员"}
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="login-email">
              邮箱（主流邮箱或 *.edu.cn / *.edu）
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="student@pku.edu.cn"
                className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="login-password">
              密码（不少于 8 位）
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                id="login-password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入密码"
                className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>
          </div>

          {mode === "register" && !regConfig.has_admin && (
            <div>
              <label className="mb-1 block text-xs font-medium text-indigo-700" htmlFor="bootstrap-token">
                首个管理员激活令牌（ADMIN_BOOTSTRAP_TOKEN）
              </label>
              <div className="relative">
                <ShieldCheck className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-indigo-500" />
                <input
                  id="bootstrap-token"
                  data-testid="bootstrap-token-input"
                  type="password"
                  required
                  value={bootstrapToken}
                  onChange={(e) => setBootstrapToken(e.target.value)}
                  placeholder="请输入服务端 .env 中的引导令牌"
                  className="w-full rounded-lg border border-indigo-300 bg-indigo-50/40 py-2 pl-9 pr-3 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
          )}

          {mode === "register" && regConfig.has_admin && regConfig.require_invite_code && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="invite-code">
                邀请码（管理员已开启邀请码保护）
              </label>
              <input
                id="invite-code"
                data-testid="invite-code-input"
                type="text"
                required
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="例如：INV-8F2A9C"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </div>
          )}

          {mode === "register" && regConfig.has_admin && !regConfig.require_invite_code && (
            <p data-testid="open-register-hint" className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
              当前已开放自由注册，无需填写邀请码。
            </p>
          )}

          {feedback && (
            <div
              className={`rounded-lg px-3 py-2 text-xs ${
                feedback.type === "error" ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"
              }`}
            >
              {feedback.text}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
          >
            {loading ? "处理中..." : mode === "login" ? "登录并进入工作台" : "完成注册"}
          </button>
        </form>
      </div>
    </div>
  );
}
