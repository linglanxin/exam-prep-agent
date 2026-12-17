import {useEffect,useState} from "react";
import {api} from "@/lib/api";
import type {MaterialItem,SubjectItem} from "@/lib/types";

export const clients=["OpenCode","Open Design","Antigravity","Codex","Claude Code","Kimi Code","WorkBuddy"];
interface Grant {
  id:string;titles:string[];client:string;subject:string;versions:Record<string,string>;current:boolean;
  pair:string;expires:number;paused:boolean;waiting:boolean;
}
interface Status {
  ready:boolean; grants:Grant[]; events:{time:number;client:string;tool:string;status:string}[];
}
export function ExternalConnections({offline}:{offline:boolean}) {
  const bridge=window.desktopBridge?.studyBridge;
  const [open,setOpen]=useState(false);
  const [status,setStatus]=useState<Status>();
  const [client,setClient]=useState("Codex");
  const [courses,setCourses]=useState<SubjectItem[]>([]);
  const [subject,setSubject]=useState("");
  const [files,setFiles]=useState<MaterialItem[]>([]);
  const [versions,setVersions]=useState<Record<string,string>>({});
  const [current,setCurrent]=useState(false);
  const [notice,setNotice]=useState("");
  const active=!!bridge && !offline && open;
  useEffect(()=>{
    if(!active) return;
    let live=true;
    const poll=()=>bridge("status").then(data=>{if(live)setStatus(data as Status);})
      .catch(()=>{if(live)setStatus(undefined);});
    void poll();
    const timer=setInterval(poll,1200);
    api.listSubjects().then(data=>{if(live)setCourses(data.subjects);}).catch(()=>setNotice("课程读取失败"));
    return ()=>{live=false;clearInterval(timer);};
  },[active,bridge]);
  useEffect(()=>{
    let live=true;
    setVersions({});setCurrent(false);setFiles([]);
    if(subject && active) api.listMaterials(subject).then(data=>{
      if(live)setFiles(data.materials.filter(m=>m.revision_id && m.category!=="exam_paper" && m.status==="ready"));
    }).catch(()=>setNotice("资料读取失败"));
    return ()=>{live=false;};
  },[subject,active]);
  async function act(op:string,g?:Grant) {
    if(!bridge) return;
    try {
      await bridge(op,g?{id:g.id,pair:g.pair}:{client,subject,versions,current});
      setStatus(await bridge("status") as Status);
      setNotice(op==="copy"?"已复制配置片段。合并到客户端已有配置，保留其他服务。":
        op==="create"?"已创建。复制配置并启动客户端，连接后在下方确认。":"");
    } catch {setNotice("操作失败，请检查登录状态、连接数量和应用版本。");}
  }
  return <section className="card space-y-3 p-4 text-sm">
    <button type="button" aria-expanded={open} className="flex w-full items-center justify-between font-semibold"
      onClick={()=>setOpen(!open)}>外部连接 · 只读 MCP<span className="text-xs text-clay-700">{open?"收起":"管理连接"}</span></button>
    {open && (!active ? <p>请在已登录且在线的 Windows 桌面端管理连接。</p> : <>
      <p className="text-xs leading-5 text-ink-500">外部客户端可查找、读页、读 Markdown 标题和查看双链。仅开放勾选的版本，最多 30 份，不含试卷。内容可能由客户端发送到其模型。每次连接需确认，15 分钟或 100 次读取后失效。退出软件需重新配置。</p>
      <div className="grid grid-cols-2 gap-2">
        <select aria-label="外部客户端" className="input" value={client} onChange={e=>setClient(e.target.value)}>
          {clients.map(name=><option key={name}>{name}</option>)}
        </select>
        <select aria-label="共享课程" className="input" value={subject} onChange={e=>setSubject(e.target.value)}>
          <option value="">选择一门课程</option>
          {courses.map(s=><option key={s.subject_id} value={s.subject_id}>{s.name}</option>)}
        </select>
      </div>
      {client==="Open Design" && <p>Open Design 暂无已验证的直接入口，请在其底层 AI 客户端配置。</p>}
      {subject && <div className="max-h-40 overflow-y-auto rounded border border-line p-2">
        {files.length===0 && <p>没有可共享的已就绪资料。</p>}
        {files.map(m=><label key={m.material_id} className="flex gap-2 py-1">
          <input type="checkbox" checked={!!versions[m.material_id]} onChange={e=>{
            const next={...versions};if(e.target.checked) next[m.material_id]=m.revision_id!;else delete next[m.material_id];setVersions(next);
          }}/>{m.folder && m.folder+"/"}{m.display_name||m.filename}</label>)}
      </div>}
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={current}
        onChange={e=>setCurrent(e.target.checked)}/>另行允许读取主阅读窗当前页（仍限勾选资料）</label>
      <button type="button" className="btn-primary btn-sm" disabled={!status?.ready || !Object.keys(versions).length ||
        Object.keys(versions).length>30 || client==="Open Design"} onClick={()=>void act("create")}>创建只读连接</button>
      {!status?.ready && <p>请检查登录有效期及桌面桥接程序。</p>}
      {notice && <p role="status">{notice}</p>}
      {status?.grants.map(g=><div key={g.id} className="space-y-2 border-t border-line pt-3">
        <strong>{g.client} · {courses.find(c=>c.subject_id===g.subject)?.name} · {Object.keys(g.versions).length} 份 · {g.id.slice(0,8)}</strong>
        <p className="max-h-20 overflow-auto break-words text-xs text-ink-600">{g.titles.join("、")}</p>
        <p className="text-xs">{g.current?"可读当前页 · ":""}{g.paused?"已暂停":g.waiting?"收到配对请求，仅确认你刚启动的连接。客户端名称是配置标签，不能证明身份。":
          g.expires>Date.now()?"已授权至 "+new Date(g.expires).toLocaleTimeString():"等待客户端连接"}</p>
        <div className="flex flex-wrap gap-3 text-xs text-clay-700">
          <button onClick={()=>void act("copy",g)}>复制{g.client==="Codex"?" TOML":" JSON"} 配置</button>
          {g.waiting && <button className="btn-primary btn-sm" onClick={()=>void act("approve",g)}>确认本次配对</button>}
          <button onClick={()=>void act("pause",g)}>{g.paused?"恢复":"暂停"}</button>
          <button onClick={()=>void act("revoke",g)}>撤销</button>
        </div>
      </div>)}
      <details><summary>本次运行的调用记录</summary>
        <div className="max-h-40 overflow-y-auto text-xs">{status?.events.map((item,i)=><p key={i}>
          {new Date(item.time).toLocaleTimeString()} · {item.client} · {item.tool} · {item.status}
        </p>)}</div>
      </details>
    </>)}
  </section>;
}
