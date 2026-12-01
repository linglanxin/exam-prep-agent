import { Key, Server, Shield, Trash2 } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { ApiClientError, api } from "@/lib/api";
import type { SystemStatus } from "@/lib/types";

export function Admin() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [inviteCount, setInviteCount] = useState(5);
  const [invitePrefix, setInvitePrefix] = useState("EXAM26");
  const [generatedCodes, setGeneratedCodes] = useState<string[]>([]);
  const [revokeCode, setRevokeCode] = useState("");
  const [resetEmail, setResetEmail] = useState("");
  const [resetPass, setResetPass] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  async function refreshStatus() {
    try {
      const s = await api.getSystemStatus();
      setStatus(s);
    } catch (err: unknown) {
      setMessage(err instanceof ApiClientError ? err.message : "加载系统状态失败");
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
      setMessage(`已${res.require_invite_code ? "开启" : "关闭"}邀请码注册限制。`);
    } catch (err: unknown) {
      setMessage(err instanceof ApiClientError ? err.message : "切换失败");
    }
  }

  async function handleBatchGenerate(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await api.batchCreateInvites(inviteCount, invitePrefix.trim() || undefined);
      setGeneratedCodes(res.codes);
      setMessage(`已生成 ${res.codes.length} 个一次性邀请码。`);
    } catch (err: unknown) {
      setMessage(err instanceof ApiClientError ? err.message : "发码失败");
    }
  }

  async function handleRevoke(code: string) {
    try {
      await api.revokeInvite(code.trim());
      setGeneratedCodes((prev) => prev.filter((c) => c !== code.trim()));
      setRevokeCode("");
      setMessage(`邀请码 ${code.trim()} 已作废。`);
    } catch (err: unknown) {
      setMessage(err instanceof ApiClientError ? err.message : "作废失败");
    }
  }

  async function handleResetPassword(e: FormEvent) {
    e.preventDefault();
    try {
      await api.resetUserPassword(resetEmail.trim(), resetPass);
      setMessage(`已重置 ${resetEmail.trim()} 的登录密码。`);
      setResetEmail("");
      setResetPass("");
    } catch (err: unknown) {
      setMessage(err instanceof ApiClientError ? err.message : "重置密码失败");
    }
  }

  const freeGB = status ? (status.disk_free_bytes / (1024 ** 3)).toFixed(2) : "-";

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-8">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Shield className="h-5 w-5 text-indigo-600" />
          <h2 className="text-lg font-bold text-slate-900">管理员控制台</h2>
        </div>
        {message && <span className="rounded-md bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">{message}</span>}
      </div>

      <div className="grid grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">注册邀请码保护</p>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-sm font-bold text-slate-900">
              {status?.require_invite_code ? "已开启" : "已关闭"}
            </span>
            <button
              type="button"
              onClick={toggleInviteSwitch}
              className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-700"
            >
              切换
            </button>
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">LibreOffice 转 PDF</p>
          <p className="mt-2 text-sm font-bold text-slate-900">
            {status?.libreoffice_available ? "可用" : "未就绪"}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">云端剩余磁盘</p>
          <p className="mt-2 text-sm font-bold text-slate-900">{freeGB} GB</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">注册用户 / 向量模型</p>
          <p className="mt-2 truncate text-sm font-bold text-slate-900">
            {status?.total_users ?? "-"} 人 · {status?.embedding_model ?? "BAAI/bge-m3"}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center gap-2">
            <Key className="h-4 w-4 text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">批量生成与作废邀请码</h3>
          </div>
          <form onSubmit={handleBatchGenerate} className="flex gap-2">
            <input
              type="number"
              min={1}
              max={100}
              value={inviteCount}
              onChange={(e) => setInviteCount(Number(e.target.value))}
              className="w-20 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
            />
            <input
              type="text"
              value={invitePrefix}
              onChange={(e) => setInvitePrefix(e.target.value)}
              placeholder="前缀"
              className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              批量发码
            </button>
          </form>

          {generatedCodes.length > 0 && (
            <ul className="mt-3 max-h-40 space-y-1.5 overflow-auto">
              {generatedCodes.map((code) => (
                <li key={code} className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1 text-xs font-mono">
                  <span>{code}</span>
                  <button
                    type="button"
                    onClick={() => handleRevoke(code)}
                    className="text-red-600 hover:text-red-800"
                    title="作废"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 flex gap-2 border-t border-slate-100 pt-3">
            <input
              type="text"
              value={revokeCode}
              onChange={(e) => setRevokeCode(e.target.value)}
              placeholder="输入要作废的邀请码"
              className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              disabled={!revokeCode.trim()}
              onClick={() => handleRevoke(revokeCode)}
              className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40"
            >
              作废邀请码
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center gap-2">
            <Server className="h-4 w-4 text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">重置学生账号密码</h3>
          </div>
          <form onSubmit={handleResetPassword} className="space-y-3">
            <input
              type="email"
              required
              value={resetEmail}
              onChange={(e) => setResetEmail(e.target.value)}
              placeholder="学生邮箱（如 stu@pku.edu.cn）"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="password"
              required
              minLength={8}
              value={resetPass}
              onChange={(e) => setResetPass(e.target.value)}
              placeholder="临时新密码（至少 8 位）"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              确认重置密码
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
