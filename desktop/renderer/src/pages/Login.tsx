import { BookOpen, Check, GraduationCap, KeyRound, Lock, Mail, ShieldCheck } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { ApiClientError, api, saveSessionCache, setAccessToken } from "@/lib/api";
import type { DesktopSession, RegisterConfig } from "@/lib/types";

interface LoginProps {
  onAuthenticated: (session: DesktopSession) => void;
}

const STUDIO_HIGHLIGHTS = [
  "本地课件 100% 留存本机，断网可翻阅与刷题",
  "回答精准标注 [S1] 课件页码，一键定位原稿",
  "多供应商 BYOK 自由切换，无 Key 也能一键打包提示词",
];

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
    <div className="flex min-h-screen bg-canvas text-ink-900">
      {/* Left Editorial Desk Atmosphere (45%) */}
      <aside className="stage relative hidden w-[45%] flex-col justify-between overflow-hidden border-r border-line p-12 lg:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_30%_20%,#F5DFD0_0%,transparent_60%)]"
        />

        <div className="relative z-10 flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-md bg-clay-500 text-paper shadow-card">
            <GraduationCap className="h-5 w-5" />
          </div>
          <div>
            <p className="font-serif text-[17px] font-semibold tracking-tight text-ink-900">期末复习 AI 助教</p>
            <p className="text-2xs text-ink-500">暖光书桌 · Warm Study Studio</p>
          </div>
        </div>

        <div className="relative z-10 max-w-md space-y-6">
          <h1 className="font-serif text-[30px] font-semibold leading-[1.35] tracking-tight text-ink-900">
            把整学期的课件，
            <br />
            变成你的考前助教
          </h1>

          <ul className="space-y-3">
            {STUDIO_HIGHLIGHTS.map((item) => (
              <li key={item} className="flex items-start gap-2.5 text-[14px] leading-relaxed text-ink-700">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sage-100 text-sage-700">
                  <Check className="h-3 w-3" />
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Decorative Rotated Paper Sheets */}
        <div aria-hidden="true" className="relative z-10 mt-6 h-44 w-full max-w-sm">
          <div className="sheet absolute bottom-2 left-2 w-60 -rotate-[4deg] border border-line p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="h-2 w-20 rounded-full bg-line-strong" />
              <span className="pill h-5 border-sage-200 bg-sage-50 px-1.5 text-[10px] text-sage-700">本校课件</span>
            </div>
            <div className="space-y-2">
              <div className="h-2 w-full rounded-full bg-line-soft" />
              <div className="h-2 w-4/5 rounded-full bg-line-soft" />
              <div className="mt-3 rounded border border-line-soft bg-raised px-2 py-1.5 font-mono text-[10px] text-ink-500">
                T(n) = 2T(n/2) + O(n)
              </div>
            </div>
          </div>

          <div className="sheet absolute bottom-5 left-28 w-64 rotate-[3deg] border border-line p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-700">
                <BookOpen className="h-3 w-3 text-clay-500" />
                第 5 章 · 内部排序
              </span>
              <span className="cite pointer-events-none">S1</span>
            </div>
            <div className="space-y-2">
              <div className="h-2 w-11/12 rounded-full bg-line" />
              <div className="h-2 w-3/4 rounded-full bg-line-soft" />
              <div className="h-2 w-5/6 rounded-full bg-clay-100" />
            </div>
          </div>
        </div>
      </aside>

      {/* Right Paper Auth Panel (55%) */}
      <main className="flex flex-1 flex-col items-center justify-center bg-paper p-8">
        <div className="w-full max-w-[380px]">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-clay-500 text-paper shadow-card">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div>
              <p className="font-serif text-base font-semibold text-ink-900">期末复习 AI 助教</p>
              <p className="text-2xs text-ink-500">本地课件 100% 留存本机</p>
            </div>
          </div>

          <div className="mb-6">
            <h2 className="font-serif text-[24px] font-semibold tracking-tight text-ink-900">
              {mode === "login" ? "欢迎回来" : regConfig.has_admin ? "创建学生账号" : "激活首个管理员"}
            </h2>
            <p className="mt-1 text-xs text-ink-500">本地课件 100% 留存本机 · 云端轻量账号协同</p>
          </div>

          <div className="seg mb-6 grid w-full grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setMode("login");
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
                邮箱（主流邮箱或 *.edu.cn / *.edu）
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-ink-400" />
                <input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="student@pku.edu.cn"
                  className="input pl-9"
                />
              </div>
            </div>

            <div>
              <label className="label" htmlFor="login-password">
                密码（不少于 8 位）
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-ink-400" />
                <input
                  id="login-password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入密码"
                  className="input pl-9"
                />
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

            <button type="submit" disabled={loading} className="btn-primary btn-lg w-full">
              {loading ? "处理中..." : mode === "login" ? "登录并进入工作台" : "完成注册"}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
