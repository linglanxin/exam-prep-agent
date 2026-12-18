import {useStudyDialog} from "@/components/studyDialog";
import {useEffect, useRef, useState} from "react";
import {api} from "@/lib/api";
import type {ChatBadge, CitationSource, MaterialItem, WebSource} from "@/lib/types";

type Kind = "自动" | "当前页" | "当前文件" | "当前章节" | "已勾选" | "当前课程";
export interface ReadingScope {
  label:string;
  materials?:{material_id:string;revision_id:string}[];
  chapter_id?:string;
  page?:number;
  selection?:string;
}
export interface Message {
  id:string; role:"user"|"assistant"; content:string; badge?:ChatBadge;
  warningBanner?:string|null; sources?:CitationSource[]; webSources?:WebSource[];
  hadImage?:boolean; reading?:ReadingScope; mode?:"concept"|"solve_problem"; status?:"pending"|"stopped"|"failed"|"done";
  retrieval?:string;
}
interface Session {id:string;name:string;messages:Message[];deleted?:boolean}
function fresh():Session { return {id:crypto.randomUUID(),name:"新对话",messages:[]}; }

function resolve(kind:Kind, file:MaterialItem|null, page:number, quote:string, files:MaterialItem[], selected:string[]):ReadingScope|null {
  if (kind==="当前课程" || (kind==="自动" && !file)) return {label:"当前课程"};
  const targets=kind==="已勾选" ? files.filter(m=>selected.includes(m.material_id)) : file?[file]:[];
  if (!targets.length || targets.length>50 || targets.some(m=>!m.revision_id)) return null;
  const materials=targets.map(m=>({material_id:m.material_id,revision_id:m.revision_id!}));
  const label=targets.map(m=>m.display_name||m.filename).join("、");
  if (kind==="当前章节") return file?.chapter_id?{label:"当前章节",chapter_id:file.chapter_id}:null;
  if (kind==="当前文件" || kind==="已勾选") return {label,materials};
  const selection=kind==="自动" && quote ? quote : undefined;
  return {label:label+" · 第 "+page+" 页"+(selection?" · 选区":""),materials,page,selection};
}

function sameScope(a:ReadingScope | undefined, b:ReadingScope) {
  if (!a || a.chapter_id !== b.chapter_id) return false;
  if (!a.materials || !b.materials) return a.materials === b.materials;
  return a.materials.length === b.materials.length && a.materials.every(m =>
    b.materials!.some(n => n.material_id === m.material_id && n.revision_id === m.revision_id));
}

export function historyFor(messages:Message[], scope:ReadingScope, through?:string) {
  const history=[];
  for(let i=1;i<messages.length;i++) {
    const a=messages[i], q=messages[i-1];
    if(!q.hadImage && q.role==="user" && a.role==="assistant" && a.status==="done" && a.badge!=="web_search_unavailable"
      && sameScope(q.reading,scope)) {
      history.push({question:q.content.slice(0,500),answer:a.content.slice(0,900)});
    }
    if (a.id === through) break;
  }
  return history.slice(-6);
}

export function useTutorControls(key:string, file:MaterialItem|null, page:number, files:MaterialItem[], selected:string[], reader?:string, sid?:string) {
  const studyDialog = useStudyDialog();
  const [kind,setKind]=useState<Kind>("自动");
  const [selection,setSelection]=useState({text:"",page:0});
  const quote=selection.page===page?selection.text:"";
  function setQuote(text:string,at=page){setSelection({text,page:at});}
  const [locked,lock]=useState<ReadingScope|null>(null);
  const source=key.slice(key.lastIndexOf(":sessions:")+10);
  const [storageError,setStorageError]=useState("");
  const [ready,setReady]=useState(!reader);
  const [sessions,setSessions]=useState<Session[]>(()=>[fresh()]);
  const saved=useRef<Session[]|undefined>(undefined);
  const version=useRef(0);
  const queue=useRef(Promise.resolve());
  useEffect(()=>{
    if (!reader || !sid) return;
    let active=true;
    setReady(false);
    void api.conversations(sid,reader,source).then(data=>{
      if (!active) return;
      if (!Number.isInteger(data.version) || !Array.isArray(data.sessions)) throw Error();
      version.current=data.version;
      const legacy=data.version===0 ? localStorage.getItem(key) : null;
      const items:Session[]=legacy ? JSON.parse(legacy) : data.sessions;
      const restored=items.map(s=>({...s,messages:s.messages.map(m=>m.status==="pending"?{...m,status:"stopped" as const}:m)}));
      const value=restored.some(s=>!s.deleted)?restored:[fresh(),...restored];
      saved.current=legacy && items.length ? undefined : value;
      setSessions(value);
      setReady(true);
    }).catch(()=>{
      if (active) {
        setStorageError("会话读取失败，已保留原记录。本次会话仅在当前窗口可用。");
        version.current=-1;
        setReady(true);
      }
    });
    return ()=>{active=false;};
  },[key,reader,sid,source]);
  const current=sessions.find(s=>!s.deleted)!;
  const controller=useRef<AbortController|null>(null);
  const reading=locked || resolve(kind,file,page,quote,files,selected);
  useEffect(()=>setQuote(""),[file?.material_id,file?.revision_id]);
  useEffect(()=>{if(selection.page!==page)setQuote("");},[page]);
  useEffect(()=>()=>controller.current?.abort(),[]);
  useEffect(()=>{
    if (!reader || !sid || !ready || saved.current===sessions || version.current<0) return;
    saved.current=sessions;
    queue.current=queue.current.then(async()=>{
      const result=await api.saveConversations(sid,reader,source,version.current,sessions);
      if (result.version!==version.current+1) throw Error();
      version.current=result.version;
      localStorage.removeItem(key);
      setStorageError("");
    }).catch(()=>setStorageError("会话未能保存到本地资料库，离开前请复制重要内容。"));
  },[sessions,key,ready,reader,sid,source]);
  function setMessages(fn:(old:Message[])=>Message[]) {
    setSessions(old=>old.map(s=>{
      if(s.id!==current.id) return s;
      const messages=fn(s.messages);
      return {...s,messages,name:!s.messages.length && s.name==="新对话"?messages[0]?.content.slice(0,22)||s.name:s.name};
    }));
  }
  function activate(id?:string) {
    const next=sessions.find(s=>s.id===id)||fresh();
    setSessions([{...next,deleted:false},...sessions.filter(s=>s.id!==next.id)]);
  }
  function remove() {
    const next=sessions.map(s=>s.id===current.id?{...s,deleted:true}:s);
    setSessions(next.every(s=>s.deleted)?[fresh(),...next]:next);
  }
  async function rename() {
    const value=await studyDialog("会话名称","为这段对话取一个容易查找的名字。","保存",current.name);
    if(value) setSessions(sessions.map(s=>s===current?{...s,name:value.slice(0,60)}:s));
  }
  return {kind,setKind,quote,setQuote,locked,lock,reading,ready,storageError,current,sessions,activate,remove,rename,setMessages,controller};
}

export function TutorControls({t,busy,reset,model}:{t:ReturnType<typeof useTutorControls>;busy:boolean;reset:()=>void;model:string}) {
  return <div className="study-actions space-y-1.5 text-xs text-ink-700">
    <div className="flex items-center gap-2">
      <select aria-label="历史会话" disabled={busy} className="min-w-0 flex-1 truncate bg-transparent"
        value={t.current.id} onChange={e=>{reset();t.activate(e.target.value);}}>
        {t.sessions.map(s=><option key={s.id} value={s.id}>{s.deleted?"恢复 · ":""}{s.name}</option>)}
      </select>
      <button disabled={busy} onClick={()=>{reset();t.activate();}}>新建</button>
      <button disabled={busy} onClick={t.rename}>改名</button>
      <button disabled={busy} onClick={()=>{reset();t.remove();}}>移除</button>
    </div>
    <div className="flex items-center gap-2">
      <span className="min-w-0 flex-1 truncate" title={model}>{model}</span>
      <select aria-label="资料范围" value={t.kind} className="bg-transparent" disabled={!!t.locked}
        onChange={e=>t.setKind(e.target.value as Kind)}>
        {["自动","当前页","当前文件","当前章节","已勾选","当前课程"].map(v=><option key={v}>{v}</option>)}
      </select>
      <button type="button" disabled={!t.reading} onClick={()=>t.lock(t.locked?null:t.reading)}>{t.locked?"解锁":"锁定"}</button>
    </div>
    <div className="truncate text-ink-500" title={t.reading?.label}>{t.reading?.label||"范围不可用，请选择资料或切换范围"}</div>
    {t.reading?.selection && <button type="button" title="移除选区" className="block w-full truncate text-left text-clay-700"
      onClick={()=>{t.lock(null);t.setQuote("");}}>× {t.reading.selection}</button>}
    {t.storageError && <p role="alert">{t.storageError}</p>}
  </div>;
}
