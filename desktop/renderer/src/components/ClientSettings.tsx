import {useStudyDialog} from "@/components/studyDialog";
import {useEffect,useState,useRef} from "react";

const routes:Record<string,string>={
  "OpenCode":"MCP · 本地命令",
  "Open Design":"通过底层客户端或复制提示词",
  "Antigravity":"MCP · JSON 配置",
  "Claude Code":"MCP · Claude Code",
  "Kimi Code":"MCP · Kimi CLI",
  "WorkBuddy":"MCP · 需确认客户端支持 stdio"
};
const detection:Record<string,string>={command:"发现命令",desktop:"发现桌面端",stale:"安装记录路径失效",missing:"未发现入口"};
interface Capabilities {version:string;loggedIn:boolean;verified:boolean}
export function ClientSettings({offline}:{offline:boolean}) {
  const studyDialog = useStudyDialog();
  const [status,setStatus]=useState<Capabilities>();
  const [inventory,setInventory]=useState<Record<string,string>>();
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const bridge=window.desktopBridge?.studyBridge;
  const loginId=useRef<string|undefined>(undefined);
  function cancelLogin(){
    if(loginId.current) void bridge?.("client-stop",{id:loginId.current}).catch(()=>setError("取消失败，请重试"));
  }
  useEffect(()=>()=>cancelLogin(),[]);
  async function run(op:string) {
    if(!bridge || busy || offline) return;
    if(op==="client-logout" && !await studyDialog("退出 Codex","仅退出本软件独立目录中的登录。下次使用需重新登录。","退出")) return;
    if(op==="client-test" && !await studyDialog("测试 Codex","仅向官方 Codex 发送一次「请回复 OK」。使用 ChatGPT 账号额度，不带课件。","发送测试")) return;
    setBusy(op);setError("");
    if(op==="client-status") {
      void bridge("client-inventory").then(value=>setInventory(value as Record<string,string>))
        .catch(()=>setInventory({}));
    }
    if(op==="client-login") loginId.current=crypto.randomUUID();
    try {setStatus(await bridge(op,loginId.current?{id:loginId.current}:undefined) as Capabilities);}
    catch(e) {
      setError(e instanceof Error?e.message.replace(/^.*?Error: /,""):"客户端不可用");
      setStatus(undefined);
    } finally {loginId.current=undefined;setBusy("");}
  }
  return <section className="card space-y-3 p-4 text-sm">
    <div className="flex flex-wrap justify-between gap-2">
      <strong>右栏来源 · Codex CLI</strong>
      <span className="text-xs text-clay-700">{busy?busy==="client-login"?"请在浏览器完成登录":"正在检查…":
        !status?"待检测":status.verified?"登录和版本已确认":status.loggedIn?"已登录，待验证":"需要独立登录"}</span>
    </div>
    <p className="text-xs leading-5 text-ink-500">使用本机官方客户端的 ChatGPT 额度。为避免带入全局说明，使用独立登录目录。检测不消耗额度。已实测版本登录后可在右栏切换，其他版本需验证一次问答。退出学习账号后，独立登录仍保留在当前 Windows 用户下。共用电脑请先退出独立登录。</p>
    <div className="flex flex-wrap items-center gap-3">
      <button disabled={offline||!bridge||!!busy} className="btn-secondary btn-sm" onClick={()=>void run("client-status")}>检测客户端</button>
      {status && !status.loggedIn && <button disabled={offline||!!busy} className="btn-primary btn-sm" onClick={()=>void run("client-login")}>官方登录</button>}
      {busy==="client-login" && <button type="button" className="btn-secondary btn-sm"
        onClick={cancelLogin}>取消登录</button>}
      {status?.loggedIn && !status.verified && <button disabled={offline||!!busy} className="btn-primary btn-sm" onClick={()=>void run("client-test")}>验证一次问答</button>}
      {status?.loggedIn && <button disabled={offline||!!busy} className="btn-secondary btn-sm" onClick={()=>void run("client-logout")}>退出独立登录</button>}
      <span className="text-xs text-ink-500">{status?.version}</span>
    </div>
    {error && <p role="alert" className="text-xs text-cinnabar-600">{error}</p>}
    <details open={!!inventory}>
      <summary className="cursor-pointer text-xs text-ink-600">其他客户端 · 在下方管理外部连接</summary>
      <table className="mt-2 w-full text-left text-xs">
        <thead className="text-ink-500"><tr><th>客户端</th><th>本机入口</th><th>使用方式</th></tr></thead>
        <tbody>{Object.entries(routes).map(([name,route])=><tr key={name} className="border-t border-line">
          <td className="py-2 font-medium">{name}</td>
          <td>{inventory?detection[inventory[name]]||"检测失败":"待检测"}</td><td>{route}</td>
        </tr>)}</tbody>
      </table>
      <p className="mt-2 text-xs text-ink-500">检测仅检查安装记录与命令入口。MCP 的回答显示在外部客户端，使用该客户端的账号和额度。需另行配对，不会自动发送资料。</p>
    </details>
  </section>;
}
