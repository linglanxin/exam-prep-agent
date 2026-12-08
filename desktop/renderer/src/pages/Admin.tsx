import { AlertTriangle, Check, Copy, Key, Server, Shield, Trash2, X } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { ApiClientError, api } from "@/lib/api";
import type { SystemStatus } from "@/lib/types";

export function Admin() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [inviteCount, setInviteCount] = useState(5);
  const [invitePrefix, setInvitePrefix] = useState("EXAM26");
  const [generatedCodes, setGeneratedCodes] = useState<string[]>([]);
  const [copiedAll, setCopiedAll] = useState(false);
  const [revokeCode, setRevokeCode] = useState("");
  const [resetEmail, setResetEmail] = useState("");
  const [resetPass, setResetPass] = useState("");
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function refreshStatus() {
    try {
      const s = await api.getSystemStatus();
      setStatus(s);
    } catch (err: unknown) {
      setNotice({ type: "err", text: err instanceof ApiClientError ? err.message : "加载系统状态失败" });
    }
  }

  useEffect(() => {
    void refreshStatus();
  }, []);

  async function toggleInviteSwitch() {
    if (!status) return;
    try {
      const res = await api.updateAdminInviteSetting(!status.require_invite_code);
      setStatus({ ...status, require_invite_code: res.require_invite_code });
      setNotice({
        type: "ok",
        text: `已${res.require_invite_code ? "开启" : "关闭"}邀请码注册限制。`,
      });
    } catch (err: unknown) {
      setNotice({ type: "err", text: err instanceof ApiClientError ? err.message : "切换失败" });
    }
  }

  async function handleBatchGenerate(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await api.batchCreateInvites(inviteCount, invitePrefix.trim() || undefined);
      setGeneratedCodes(res.codes);
      setCopiedAll(false);
      setNotice({ type: "ok", text: `已生成 ${res.codes.length} 个一次性邀请码。` });
    } catch (err: unknown) {
      setNotice({ type: "err", text: err instanceof ApiClientError ? err.message : "发码失败" });
    }
  }

  async function handleCopyAllCodes() {
    if (generatedCodes.length === 0) return;
    try {
      await navigator.clipboard.writeText(generatedCodes.join("\n"));
      setCopiedAll(true);
      setNotice({ type: "ok", text: `已复制 ${generatedCodes.length} 个邀请码到剪贴板。` });
      window.setTimeout(() => setCopiedAll(false), 2000);
    } catch {
      setNotice({ type: "err", text: "剪贴板写入失败，请手动复制。" });
    }
  }

  async function handleRevoke(code: string) {
    try {
      await api.revokeInvite(code.trim());
      setGeneratedCodes((prev) => prev.filter((c) => c !== code.trim()));
      setRevokeCode("");
      setNotice({ type: "ok", text: `邀请码 ${code.trim()} 已作废。` });
    } catch (err: unknown) {
      setNotice({ type: "err", text: err instanceof ApiClientError ? err.message : "作废失败" });
    }
  }

  function handleResetFormSubmit(e: FormEvent) {
    e.preventDefault();
    if (!resetEmail.trim() || resetPass.length < 8) return;
    setConfirmResetOpen(true);
  }

  async function executeResetPassword() {
    setResetting(true);
    try {
      await api.resetUserPassword(resetEmail.trim(), resetPass);
      setNotice({ type: "ok", text: `已重置 ${resetEmail.trim()} 的登录密码。` });
      setResetEmail("");
      setResetPass("");
      setConfirmResetOpen(false);
    } catch (err: unknown) {
      setNotice({ type: "err", text: err instanceof ApiClientError ? err.message : "重置密码失败" });
    } finally {
      setResetting(false);
    }
  }

  const freeBytes = status?.disk_free_bytes ?? null;
  const freeGBNum = freeBytes !== null ? freeBytes / 1024 ** 3 : null;
  const freeGB = freeGBNum !== null ? freeGBNum.toFixed(2) : "-";
  const diskDotClass =
    freeGBNum === null
      ? "bg-ink-300"
      : freeGBNum >= 5
        ? "bg-sage-500"
        : freeGBNum >= 1
          ? "bg-ochre-500"
          : "bg-cinnabar-500";

  return (
    <div className="mx-auto max-w-[1080px] space-y-6 px-8 py-8">
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-clay-50 text-clay-600 border border-clay-100">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-serif text-[26px] font-semibold tracking-tight text-ink-900">管理员控制台</h1>
            <p className="mt-1 text-sm text-ink-500">
              云端辅助节点状态监控、邀请码保护开关与学生账号运维。
            </p>
          </div>
        </div>

        {notice && (
          <div
            className={`rounded-md border px-3 py-2 text-xs font-medium ${
              notice.type === "ok"
                ? "border-sage-200 bg-sage-50 text-sage-700"
                : "border-cinnabar-100 bg-cinnabar-50 text-cinnabar-600"
            }`}
          >
            {notice.text}
          </div>
        )}
      </header>

      {/* 4 Warm Stat Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card p-4">
          <p className="text-xs text-ink-500">注册邀请码保护</p>
          <div className="mt-2.5 flex items-center justify-between gap-3">
            <span className="font-serif text-2xl font-semibold text-ink-900">
              {status?.require_invite_code ? "已开启" : "已关闭"}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(status?.require_invite_code)}
              aria-label="切换注册邀请码保护"
              disabled={!status}
              onClick={toggleInviteSwitch}
              className={`relative inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-150 ease-soft disabled:cursor-not-allowed disabled:opacity-50 ${
                status?.require_invite_code ? "bg-sage-500" : "bg-line-strong"
              }`}
            >
              <span
                aria-hidden="true"
                className={`inline-block h-4 w-4 rounded-full bg-sheet shadow-card transition-transform duration-150 ease-soft ${
                  status?.require_invite_code ? "translate-x-5" : "translate-x-1"
                }`}
              />
            </button>
          </div>
        </div>

        <div className="card p-4">
          <p className="text-xs text-ink-500">LibreOffice 转 PDF</p>
          <div className="mt-2.5 flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`h-2.5 w-2.5 rounded-full ${
                status ? (status.libreoffice_available ? "bg-sage-500" : "bg-cinnabar-500") : "bg-ink-300"
              }`}
            />
            <span className="font-serif text-2xl font-semibold text-ink-900">
              {status?.libreoffice_available ? "可用" : "未就绪"}
            </span>
          </div>
        </div>

        <div className="card p-4">
          <p className="text-xs text-ink-500">云端剩余磁盘</p>
          <div className="mt-2.5 flex items-center gap-2">
            <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${diskDotClass}`} />
            <span className="font-serif text-2xl font-semibold tabular-nums text-ink-900">{freeGB} GB</span>
          </div>
        </div>

        <div className="card p-4">
          <p className="text-xs text-ink-500">注册用户 / 向量模型</p>
          <p className="mt-2.5 font-serif text-2xl font-semibold tabular-nums text-ink-900">
            {status?.total_users ?? "-"} <span className="font-sans text-sm font-normal text-ink-500">人</span>
          </p>
          <p className="mt-0.5 truncate font-mono text-2xs text-ink-500">
            {status?.embedding_model ?? "BAAI/bge-m3"}
          </p>
        </div>
      </section>

      {/* Main Operations Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Invite Management Card */}
        <section className="card overflow-hidden lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-5 py-4">
            <div className="flex items-center gap-2">
              <Key className="h-4 w-4 text-clay-500" />
              <h2 className="font-serif text-[18px] font-semibold text-ink-900">批量生成与作废邀请码</h2>
            </div>
            {generatedCodes.length > 0 && (
              <button type="button" onClick={handleCopyAllCodes} className="btn-secondary btn-sm">
                {copiedAll ? <Check className="h-3.5 w-3.5 text-sage-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedAll ? "已复制全部" : "复制全部"}
              </button>
            )}
          </div>

          <form onSubmit={handleBatchGenerate} className="flex flex-wrap gap-2 border-b border-line-soft p-5">
            <input
              type="number"
              min={1}
              max={100}
              aria-label="生成数量"
              value={inviteCount}
              onChange={(e) => setInviteCount(Number(e.target.value))}
              className="input w-20 text-center font-mono"
            />
            <input
              type="text"
              aria-label="邀请码前缀"
              value={invitePrefix}
              onChange={(e) => setInvitePrefix(e.target.value)}
              placeholder="前缀（如 EXAM26）"
              className="input flex-1 font-mono text-[13px]"
            />
            <button type="submit" className="btn-primary">
              批量发码
            </button>
          </form>

          {generatedCodes.length > 0 ? (
            <div className="max-h-60 overflow-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="h-9 bg-sunken text-2xs uppercase tracking-wider text-ink-500">
                    <th className="px-5 font-semibold">邀请码</th>
                    <th className="px-4 font-semibold">状态</th>
                    <th className="px-5 text-right font-semibold">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {generatedCodes.map((code) => (
                    <tr
                      key={code}
                      className="h-11 border-t border-line-soft transition-colors hover:bg-canvas/60"
                    >
                      <td className="px-5 font-mono text-[13px] text-ink-900">{code}</td>
                      <td className="px-4">
                        <span className="pill border-sage-200 bg-sage-50 text-sage-700">未使用</span>
                      </td>
                      <td className="px-5 text-right">
                        <button
                          type="button"
                          onClick={() => handleRevoke(code)}
                          className="btn-danger-soft btn-sm"
                          title="作废邀请码"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          作废
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="px-5 py-7 text-center text-xs text-ink-400">
              点击「批量发码」生成一次性邀请码，列表将显示在此处并支持一键复制或作废。
            </div>
          )}

          <div className="flex gap-2 border-t border-line-soft bg-canvas/50 px-5 py-4">
            <input
              type="text"
              value={revokeCode}
              onChange={(e) => setRevokeCode(e.target.value)}
              placeholder="输入已有邀请码手动指定作废"
              className="input h-9 flex-1 font-mono text-xs"
            />
            <button
              type="button"
              disabled={!revokeCode.trim()}
              onClick={() => handleRevoke(revokeCode)}
              className="btn-danger-soft btn-sm shrink-0"
            >
              作废邀请码
            </button>
          </div>
        </section>

        {/* Password Reset Card */}
        <section className="card flex flex-col justify-between p-5 lg:col-span-5">
          <div>
            <div className="mb-1 flex items-center gap-2">
              <Server className="h-4 w-4 text-clay-500" />
              <h2 className="font-serif text-[18px] font-semibold text-ink-900">重置学生账号密码</h2>
            </div>
            <p className="mb-5 text-xs text-ink-500">
              为遗忘密码的同学设置临时新密码；提交前将弹出二次确认弹窗防止误操作。
            </p>

            <form onSubmit={handleResetFormSubmit} className="space-y-4">
              <div>
                <label className="label" htmlFor="admin-reset-email">
                  学生邮箱
                </label>
                <input
                  id="admin-reset-email"
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="stu@pku.edu.cn"
                  className="input"
                />
              </div>

              <div>
                <label className="label" htmlFor="admin-reset-pass">
                  临时新密码（至少 8 位）
                </label>
                <input
                  id="admin-reset-pass"
                  type="password"
                  required
                  minLength={8}
                  value={resetPass}
                  onChange={(e) => setResetPass(e.target.value)}
                  placeholder="请输入临时新密码"
                  className="input"
                />
              </div>

              <button type="submit" className="btn-danger-soft w-full">
                确认重置密码
              </button>
            </form>
          </div>
        </section>
      </div>

      {/* Cinnabar Confirm Modal for Password Reset */}
      {confirmResetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => !resetting && setConfirmResetOpen(false)}
          className="fixed inset-0 z-50 grid place-items-center bg-ink-900/35 p-4 backdrop-blur-[2px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[460px] max-w-[92vw] rounded-xl border border-line bg-paper shadow-float"
          >
            <div className="flex items-center justify-between px-6 pb-3 pt-5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-cinnabar-50 text-cinnabar-500">
                  <AlertTriangle className="h-4 w-4" />
                </span>
                <h3 className="font-serif text-lg font-semibold text-ink-900">确认重置学生密码</h3>
              </div>
              <button
                type="button"
                aria-label="关闭弹窗"
                disabled={resetting}
                onClick={() => setConfirmResetOpen(false)}
                className="icon-btn"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-6 pb-4 text-sm leading-relaxed text-ink-700">
              即将把账号 <span className="font-mono font-semibold text-ink-900">{resetEmail.trim()}</span>{" "}
              的登录密码重置为新的临时密码，该学生原密码将立即失效。
            </div>

            <div className="flex justify-end gap-2 rounded-b-xl border-t border-line-soft bg-canvas/40 px-6 py-4">
              <button
                type="button"
                disabled={resetting}
                onClick={() => setConfirmResetOpen(false)}
                className="btn-secondary"
              >
                取消
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={() => void executeResetPassword()}
                className="btn-danger"
              >
                {resetting ? "重置中..." : "确认重置"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
