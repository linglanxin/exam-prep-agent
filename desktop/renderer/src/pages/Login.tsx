import { ArrowRight, Eye, EyeOff, KeyRound, Lock, Mail, ShieldCheck } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { ApiClientError, api, saveSessionCache, setAccessToken } from "@/lib/api";
import { StudyMark } from "@/components/StudyMark";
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
  const [showPassword, setShowPassword] = useState(false);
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
    <main className="login-scene flex min-h-screen items-center justify-center p-4 sm:justify-end sm:pr-[7vw]">
      <div className="w-full max-w-[434px] rounded-[22px] bg-paper px-6 py-8 shadow-float sm:p-10">
        <div className="mb-8 flex items-center gap-2.5 text-[17px] font-semibold text-clay-800">
          <StudyMark size={34} />
          期末复习 AI 助教
        </div>
        <div className="mb-6">
          <h1 className="font-serif text-[30px] font-bold leading-tight">
            {mode === "login" ? "欢迎回来" : regConfig.has_admin ? "创建学生账号" : "激活首个管理员"}
          </h1>
          <p className="mt-2 text-sm text-ink-500">
            {mode === "login" ? "登录后，继续上次的课程复习。" : "使用常用邮箱或学校邮箱注册。"}
          </p>
        </div>

        <div className="seg mb-6 grid w-full grid-cols-2 !p-1">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setShowPassword(false);
              setFeedback(null);
            }}
            className={`seg-item ${mode === "login" ? "seg-item-on" : ""}`}
          >
            账号登录
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("register");
              setShowPassword(false);
              setFeedback(null);
            }}
            className={`seg-item ${mode === "register" ? "seg-item-on" : ""}`}
          >
            {regConfig.has_admin ? "学生注册" : "激活管理员"}
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="label" htmlFor="login-email">
              邮箱地址
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-ink-400" />
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
                placeholder="请输入邮箱地址"
                className="input pl-9"
              />
            </div>
          </div>

          <div>
            <label className="label" htmlFor="login-password">
              密码
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-ink-400" />
              <input
                id="login-password"
                type={showPassword ? "text" : "password"}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "login" ? "请输入密码" : "至少 8 位字符"}
                className="input pl-9 pr-11"
              />
              <button type="button" aria-label={showPassword ? "隐藏密码" : "显示密码"}
                className="icon-btn absolute right-1.5 top-1.5" onClick={() => setShowPassword(!showPassword)}>
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>

          {mode === "register" && !regConfig.has_admin && (
            <div className="rounded-lg border border-ochre-200 bg-ochre-50 p-3.5">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ochre-700">
                <ShieldCheck className="h-4 w-4 text-ochre-600" />
                <span>首个管理员激活</span>
              </div>
              <label className="mb-1.5 block text-xs font-medium text-ochre-700" htmlFor="bootstrap-token">
                激活令牌（ADMIN_BOOTSTRAP_TOKEN）
              </label>
              <input
                id="bootstrap-token"
                data-testid="bootstrap-token-input"
                type="password"
                required
                value={bootstrapToken}
                onChange={(e) => setBootstrapToken(e.target.value)}
                placeholder="请输入服务端 .env 中的引导令牌"
                className="input font-mono text-[13px]"
              />
            </div>
          )}

          {mode === "register" && regConfig.has_admin && regConfig.require_invite_code && (
            <div>
              <label className="label" htmlFor="invite-code">
                邀请码（管理员已开启邀请码保护）
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-ink-400" />
                <input
                  id="invite-code"
                  data-testid="invite-code-input"
                  type="text"
                  required
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="例如：INV-8F2A9C"
                  className="input pl-9 font-mono text-[13px]"
                />
              </div>
            </div>
          )}

          {mode === "register" && regConfig.has_admin && !regConfig.require_invite_code && (
            <p
              data-testid="open-register-hint"
              className="rounded border border-sage-200 bg-sage-50 px-3 py-2 text-xs text-sage-700"
            >
              当前已开放自由注册，无需填写邀请码。
            </p>
          )}

          {feedback && (
            <div
              className={`rounded border px-3 py-2 text-[13px] ${
                feedback.type === "error"
                  ? "border-cinnabar-100 bg-cinnabar-50 text-cinnabar-600"
                  : "border-sage-200 bg-sage-50 text-sage-700"
              }`}
            >
              {feedback.text}
            </div>
          )}

          <button type="submit" disabled={loading} className="btn-primary btn-lg !mt-6 !h-12 w-full !text-[15px]">
            {loading ? "处理中..." : mode === "login" ? "登录并进入工作台" : "完成注册"}
            {!loading && <ArrowRight size={17} />}
          </button>
        </form>
      </div>
    </main>
  );
}
