import {useStudyDialog} from "@/components/studyDialog";
import { useEffect, useRef, useState } from "react";
import { api, fetchLocalBinary } from "@/lib/api";
import { isMarkdown } from "@/lib/materialFiles";
import type { MaterialItem } from "@/lib/types";
import {MarkdownMath} from "./MarkdownMath";
import { candidates, renderLinks, parseNote, portable, type Index, type Link } from "@/lib/wiki";
import { readPreference, savePreference } from "@/lib/reading";

interface Draft { importId?:string; id:string; revision?:string; title:string; body:string; pins: Link[] }
const blank = (): Draft => ({ id:"",title:"",body:"",pins:[] });
const message = (e:unknown) => e instanceof Error ? e.message : "无法完成笔记操作";
const name = (m:MaterialItem) => m.display_name || m.filename;
async function read(m:MaterialItem) {
  return new TextDecoder().decode(await fetchLocalBinary("/local/files/preview/"+m.material_id));
}

export function useNotes(sid:string,scope:string,materials:MaterialItem[],offline:boolean,
  open:(m:MaterialItem,page?:number)=>void, refresh:()=>Promise<void>) {
  const studyDialog = useStudyDialog();
  const [panel,setPanel] = useState<"AI"|"笔记"|"关联">("AI");
  const [indexes,setIndexes] = useState<Index[]>([]);
  const [notice,setNotice] = useState("");
  const key = scope+":note-draft";
  const [draft,setDraft] = useState<Draft>(()=>readPreference(key,blank()));
  const [dirty,setDirty] = useState(()=>!!readPreference(key,null));
  const [busy,setBusy] = useState(false);
  const [blocked,setBlocked] = useState(dirty);
  const [jump,setJump] = useState<{id:string;anchor?:string;offset?:number}>();
  const [choice,setChoice] = useState<{src:Index;link:Link}>();
  const editing = useRef(draft);
  const generation = useRef(0);
  const operation = useRef<"select" | "save" | null>(null);
  useEffect(() => () => { generation.current++; }, []);
  const files = materials.filter(m=>isMarkdown(m.filename));
  useEffect(()=>{
    let live = true;
    if (!materials.some(m=>m.revision_id && isMarkdown(m.filename))) { setIndexes([]); return; }
    void (async()=>{
      const {notes} = await api.notes(sid);
      if (!live) return;
      if (!Array.isArray(notes)) throw new Error("笔记索引响应无效");
      setIndexes(notes);
      for (const m of files) {
        if (!live) return;
        if (!m.revision_id || notes.some(n=>n.material_id===m.material_id && n.revision_id===m.revision_id)) continue;
        try {
          const body = await read(m);
          if (!live) return;
          if (body.length>2000000) { setNotice("超过 200 万字的原件只提供阅读。"); continue; }
          const parsed = parseNote(body,m,materials);
          if (!offline) await api.indexNote(sid,m.material_id,{expected_revision:m.revision_id,...parsed});
          if (live) setIndexes(prev=>[...prev.filter(n=>n.material_id!==m.material_id),
            {...parsed,editable:false,material_id:m.material_id,revision_id:m.revision_id!}]);
        } catch { if (live) setNotice("部分笔记未能建立链接索引。"); }
      }
    })().catch(()=>{ if (live) setNotice("笔记索引读取失败"); });
    return ()=>{live=false;};
  },[materials,sid,offline]);

  function change(next:Draft) {
    editing.current = next;
    setDraft(next); setDirty(true); savePreference(key,next);
  }
  function reset(next=blank()) {
    editing.current=next;
    setDraft(next); setDirty(false); setBlocked(false); setNotice(""); savePreference(key,null);
  }
  async function select(id:string) {
    if (operation.current || editing.current !== draft) return;
    operation.current = "select";
    const epoch = ++generation.current;
    setBusy(true);
    try {
      if (dirty && !await studyDialog("切换笔记","当前笔记还有未保存的修改。","放弃修改")) return;
      if (epoch !== generation.current || editing.current !== draft) return;
      const file = files.find(m=>m.material_id===id);
      if (!file) { reset(); return; }
      const body = await read(file);
      if (epoch !== generation.current || editing.current !== draft) return;
      const matches = (n:Index) => n.material_id===id && n.revision_id===file.revision_id;
      // Index hydration may still be in flight on first open.
      const index = indexes.find(matches) ?? (await api.notes(sid)).notes.find(matches);
      if (epoch !== generation.current || editing.current !== draft) return;
      const title = file.filename.replace(/\.md$|\.markdown$/i,"");
      if (index?.editable) reset({id,revision:file.revision_id,title,body,pins:index.links});
      else {
        reset({importId:id,id:"",title:title+" 副本",body:body+"\n\n来源：[["+file.filename+"]]\n",pins:index?.links || []});
      }
    } catch(e) { if (epoch === generation.current) setNotice(message(e)); }
    finally { operation.current=null; setBusy(false); }
  }
  const source = files.find(m=>m.material_id===draft.id) || {};
  async function save(copy=false) {
    if (!draft.title.trim() || operation.current || offline || editing.current !== draft) return;
    operation.current = "save";
    const epoch = generation.current;
    setBusy(true);
    try {
      const parsed = parseNote(draft.body,source,materials,draft.pins);
      const saved = await api.saveNote(sid,copy?"":draft.id,{title:draft.title+(copy?" 副本":""),
        body:draft.body,...parsed,expected_revision:copy?undefined:draft.revision});
      if (epoch !== generation.current || editing.current.id !== draft.id) return;
      const latest = editing.current;
      const next = {...latest, importId:undefined, id:saved.material_id, revision:saved.revision_id,
        title:copy && latest.title===draft.title ? saved.filename.replace(/\.md$/i,"") : latest.title,
        pins:latest === draft ? parsed.links : latest.pins};
      if (editing.current === draft) {reset(next);setNotice("已保存到本地");}
      else change(next);
      try { await refresh(); }
      catch {
        if (epoch === generation.current) setNotice("笔记已保存，资料列表刷新失败");
      }
    } catch(e) {
      if (epoch === generation.current) { setBlocked(true); setNotice(message(e)); }
    }
    finally { operation.current=null; setBusy(false); }
  }
  useEffect(()=>{
    if (!dirty || busy || blocked || offline || !draft.title.trim() || !draft.body.trim()) return;
    const timer = setTimeout(()=>void save(),1200);
    return ()=>clearTimeout(timer);
  },[draft,dirty,busy,blocked,offline]);

  function append(text:string,target?:MaterialItem,allPages=false) {
    setPanel("笔记");
    const previous=editing.current;
    const body=previous.body+(previous.body?"\n\n":"")+text;
    const parsed = parseNote(body,source,materials,previous.pins);
    const link=parsed.links.at(-1);
    if (target && link && link.offset>=previous.body.length) link.target=target.material_id;
    if (target && allPages) for(const l of parsed.links) {
      if(l.offset>=previous.body.length && l.label===target.filename && /^page=\d+$/.test(l.anchor))
        l.target=target.material_id;
    }
    change({...previous,body,pins:parsed.links});
  }

  function follow(src:Index,link:Link) {
    setNotice("");setChoice(undefined);
    const target=materials.find(m=>m.material_id===link.target);
    if (!target) {
      setPanel("关联");setChoice({src,link});
      setNotice(link.target ? "目标已移除，请检查回收站或重新绑定。" : "请选择链接目标。");
      return;
    }
    const page = /^page=(\d+)$/.exec(link.anchor);
    if (page && (+page[1]<1 || +page[1]>target.page_count)) {
      setPanel("关联");setNotice("链接页码已失效。");return;
    }
    if (link.anchor && !page && !isMarkdown(target.filename)) {
      setPanel("关联");setNotice("此文件需要使用 #page=页码 定位。");return;
    }
    setJump({id:target.material_id,anchor:page?undefined:link.anchor});
    open(target,page?Number(page[1]):undefined);
  }

  async function bind(m:MaterialItem) {
    if (!choice || offline) return;
    const {src,link}=choice;
    const links=src.links.map(l=>l.offset===link.offset?{...l,target:m.material_id}:l);
    try {
      await api.indexNote(sid,src.material_id,{expected_revision:src.revision_id,headings:src.headings,links});
      setIndexes(old=>old.map(i=>i.material_id===src.material_id?{...i,links}:i));
      if (editing.current===draft && draft.id===src.material_id && !operation.current) {
        const next={...draft,pins:links};
        if (dirty) change(next); else reset(next);
      }
      setChoice(undefined);setNotice("已绑定到 "+name(m));
    } catch(e) {setNotice(message(e));}
  }
  return {panel,setPanel,indexes,draft,change,save,select,dirty,busy,blocked,append,jump,setJump,follow,notice,setNotice,
    choice,bind,setChoice,files,materials,offline,open,source};
}

export function NoteDesk({notes:n,active,page}:{notes:ReturnType<typeof useNotes>;active:MaterialItem|null;page:number}) {
  const studyDialog = useStudyDialog();
  const editor=useRef<HTMLTextAreaElement>(null);
  const [cursor,setCursor]=useState(0);
  const [preview,setPreview]=useState(false);
  const [onlyPage,setOnlyPage]=useState(false);
  const [mentions,setMentions]=useState<{file:MaterialItem;snippet:string}[]>([]);
  const [searched,setSearched]=useState(false);
  const [finding,setFinding]=useState(false);
  const request=useRef(0);
  useEffect(()=>{
    request.current++;
    setMentions([]); setSearched(false); setFinding(false);
  },[active?.material_id,active?.revision_id,n.indexes]);
  async function findMentions() {
    if (!active) return;
    const term=name(active).replace(/\.[^.]+$/,"").trim();
    if (!term) return;
    const seq=++request.current;
    setFinding(true);
    try {
      const hits=[];
      for (;;) {
        const result=await api.searchLibrary(term,active.subject_id,hits.length);
        if (seq!==request.current) return;
        hits.push(...result.hits);
        if (!result.hits.length || hits.length>=result.total || result.total===undefined) break;
      }
      const found:{file:MaterialItem;snippet:string}[]=[];
      for (const hit of hits) {
        const file=n.files.find(m=>m.material_id===hit.material_id);
        if (!file || file.material_id===active.material_id ||
          n.indexes.some(i=>i.material_id===file.material_id && i.links.some(l=>l.target===active.material_id))) continue;
        if (hit.snippet.toLowerCase().includes(term.toLowerCase())) found.push({file,snippet:hit.snippet});
      }
      setMentions(found);setSearched(true);
    } catch { n.setNotice("未能检索提及，请重试"); }
    finally { if (seq===request.current) setFinding(false); }
  }
  const {draft,materials,offline}=n;
  const current=n.indexes.find(i=>i.material_id===active?.material_id);
  const outgoing=current?.links || [];
  const incoming=n.indexes.flatMap(src=>src.links.filter(l=>l.target===active?.material_id &&
    (!onlyPage || l.anchor==="page="+page)).map(link=>({src,link})));
  const issues=outgoing.filter(l=>{
    const m=materials.find(item=>item.material_id===l.target);
    if (!m) return true;
    if (!l.anchor) return false;
    if (/^page=\d+$/.test(l.anchor)) return Number(l.anchor.slice(5))<1 || Number(l.anchor.slice(5))>m.page_count;
    const headings=n.indexes.find(i=>i.material_id===m.material_id)?.headings || [];
    return headings.filter(h=>h===l.anchor).length!==1;
  });
  const choices=n.choice ? candidates(n.choice.link.label,{},materials) : [];
  const partial=/\[\[([^\[\]\n]*)$/.exec(draft.body.slice(0,cursor))?.[1];
  const [filter,heading] = (partial ?? "").split("#");
  function replace(start:number,end:number,text:string,target?:MaterialItem) {
    const body=draft.body.slice(0,start)+text+draft.body.slice(end);
    const pins=parseNote(body,n.source,materials,draft.pins).links;
    const inserted=pins.find(l=>l.offset===start);
    if (target && inserted) inserted.target=target.material_id;
    n.change({...draft,body,pins});
    const next=start+text.length;
    setCursor(next);
    requestAnimationFrame(()=>{editor.current?.focus();editor.current?.setSelectionRange(next,next);});
  }
  function insert(m:MaterialItem,anchor="") {
    if(partial===undefined)return;
    const end=cursor+(draft.body.startsWith("]]",cursor)?2:0);
    replace(cursor-partial.length-2,end,"[["+m.filename+(anchor?"#"+anchor:"")+"]]",m);
  }
  function format(left:string,right="") {
    const el=editor.current;
    if(!el)return;
    const {selectionStart:start,selectionEnd:end}=el;
    replace(start,end,left+draft.body.slice(start,end)+right);
    if(right)requestAnimationFrame(()=>el.setSelectionRange(start+left.length,end+left.length));
  }
  const rendered=preview?parseNote(draft.body,n.source,materials,draft.pins):null;
  async function exportCourse() {
    if(n.dirty || n.busy){n.setNotice("请先保存笔记");return;}
    if(!await studyDialog("导出本课程笔记","包含已保存的 Markdown 笔记和笔记引用的本课程 PDF 预览。导出文件未经加密，请妥善保管。","导出 ZIP"))return;
    try {
      n.setNotice("正在打包本课程笔记…");
      const {exportVault}=await import("@/lib/exportVault");
      const missing=await exportVault(materials,n.indexes);
      n.setNotice(missing?"已导出，存在未转换链接，请查看压缩包内清单。":"已导出 Markdown 和引用附件");
    }catch(e){n.setNotice(message(e));}
  }
  function exportNote() {
    const links=parseNote(draft.body,n.source,materials,draft.pins).links;
    const {result,unresolved}=portable(draft.body,links,materials);
    const url=URL.createObjectURL(new Blob([result],{type:"text/markdown;charset=utf-8"}));
    const a=document.createElement("a");a.href=url;a.download=(draft.title || "笔记")+".md";a.click();
    setTimeout(()=>URL.revokeObjectURL(url),10000);
    n.setNotice(unresolved.length?"未转换："+unresolved.join("、"):"已导出笔记，引用附件需另行放到同目录。");
  }
  return <div className="study-actions flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3 text-sm">
    {n.notice && <p role="status" className="break-words text-xs text-clay-700">{n.notice}</p>}
    {n.panel==="笔记" ? <>
      <div className="flex gap-1">
        <select aria-label="选择笔记" className="input min-w-0 flex-1 !text-xs" disabled={n.busy || offline}
          value={draft.importId || draft.id} onChange={e=>void n.select(e.target.value)}>
          <option value="">新笔记</option>
          {n.files.map(m=><option key={m.material_id} value={m.material_id}>
            {m.folder ? m.folder+"/":""}{name(m)}{n.indexes.find(i=>i.material_id===m.material_id)?.editable?"":" · 原件只读"}
          </option>)}
        </select>
        <button disabled={n.busy || offline} className="btn-secondary btn-sm" onClick={()=>void n.select("")}>新建</button>
      </div>
      <input className="input" placeholder="笔记标题" disabled={offline} value={draft.title} maxLength={230}
        onChange={e=>n.change({...draft,title:e.target.value})} />
      <div className="flex flex-wrap gap-1" aria-label="笔记格式">
        <button disabled={offline} onClick={()=>format("## ")}>标题</button>
        <button disabled={offline} onClick={()=>format("**","**")}>加粗</button>
        <button disabled={offline} onClick={()=>format("- ")}>列表</button>
        <button disabled={offline} onClick={()=>format("$","$")}>公式</button>
        <button disabled={offline} onClick={()=>format("[[")}>双链</button>
        <button aria-pressed={preview} onClick={()=>setPreview(!preview)}>{preview?"收起预览":"实时预览"}</button>
      </div>
      <textarea ref={editor} onSelect={e=>setCursor(e.currentTarget.selectionStart)} className="min-h-40 flex-1 resize-none rounded-lg border border-line bg-paper p-3 leading-7 outline-none focus:border-clay-500"
        placeholder="使用 Markdown，输入 [[ 链接资料" value={draft.body} readOnly={offline}
        onChange={e=>{setCursor(e.target.selectionStart);n.change({...draft,body:e.target.value});}} />
      {partial!==undefined && <div className="max-h-32 overflow-auto bg-raised p-2 text-xs">
        {materials.filter(m=>[name(m),m.filename,m.folder||""].some(v=>v.toLowerCase().includes(filter.toLowerCase()))).map(m=>
          heading===undefined ? <button className="block py-1" key={m.material_id} onClick={()=>insert(m)}>{m.folder} / {m.filename}</button>
          : n.indexes.find(i=>i.material_id===m.material_id)?.headings.filter(h=>h.includes(heading)).map((h,i)=>
            <button key={m.material_id+i} className="block" onClick={()=>insert(m,h)}>{m.filename} · {h}</button>))}
      </div>}
      {rendered && <section aria-label="笔记预览" className="min-h-32 flex-1 overflow-auto rounded-lg border border-line bg-raised p-3">
        <MarkdownMath content={renderLinks(draft.body,rendered.links)} documentMode className="note-reader"
          onWiki={offset=>{
            const link=rendered.links.find(l=>l.offset===offset);
            if(link?.target) n.follow({...rendered,material_id:draft.id,revision_id:draft.revision||"",editable:true},link);
            else n.setNotice("请先保存笔记并在关联栏确认链接目标");
          }}/>
      </section>}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button className="btn-primary btn-sm" disabled={n.busy || offline || !draft.title.trim()} onClick={()=>void n.save()}>{draft.importId ? "保存为副本" : "保存笔记"}</button>
        {n.blocked && <button disabled={n.busy || offline} onClick={()=>void n.save(true)}>另存副本</button>}
        {active && <button disabled={offline} onClick={()=>n.append("[["+active.filename+(isMarkdown(active.filename)?"":"#page="+page)+"]]",active)}>引用当前页</button>}
        <button onClick={exportNote}>导出当前笔记</button>
        <button onClick={()=>void exportCourse()}>导出课程笔记包</button>
        <span>{n.busy?"处理中":n.dirty?"草稿待保存":""}</span>
      </div>
      {draft.id && <button className="text-clay-700" onClick={()=>{
        const m=materials.find(m=>m.material_id===draft.id);if(m)n.open(m);
      }}>在中栏阅读</button>}
    </> : <>
      {n.choice && <div className="rounded border border-line p-2">
        <strong>绑定「{n.choice.link.label}」</strong>
        {[...materials].sort((a,b)=>Number(choices.includes(b))-Number(choices.includes(a))).map(m=><button className="block truncate py-1 text-left" key={m.material_id} disabled={offline}
          onClick={()=>void n.bind(m)}>{m.folder || "未归档"} / {name(m)} · {m.material_id.slice(-5)}</button>)}
        <button onClick={()=>n.setChoice(undefined)}>取消</button>
      </div>}
      {!!issues.length && <p className="text-xs text-cinnabar-600">待检查 · {issues.length} 条链接的目标或位置无法唯一确定</p>}
      <strong>出链 · {outgoing.length}</strong>
      {current && outgoing.map(l=><div key={l.offset} className="flex gap-2">
        <button className="min-w-0 flex-1 truncate text-left text-clay-700" onClick={()=>n.follow(current,l)}>
          {materials.find(m=>m.material_id===l.target)?.display_name || l.label}
          {l.anchor && "#"+l.anchor}{issues.includes(l) && " · 待修复"}
        </button>
        <button disabled={offline} onClick={()=>n.setChoice({src:current,link:l})}>重绑</button>
      </div>)}
      <div className="flex justify-between"><strong>反向链接 · {incoming.length}</strong>
        <label><input type="checkbox" checked={onlyPage} onChange={e=>setOnlyPage(e.target.checked)} /> 仅本页</label></div>
      {incoming.map(({src,link})=>{
        const from=materials.find(m=>m.material_id===src.material_id);
        return from && <button key={src.material_id+":"+link.offset} className="rounded-lg border border-line p-2 text-left hover:bg-raised"
          onClick={()=>{n.setJump({id:src.material_id,offset:link.offset});n.open(from);}}>
          <strong>{name(from)}</strong><span className="block break-all text-xs text-ink-500">{link.context}</span></button>;
      })}
      <button className="btn-secondary btn-sm" disabled={!active || finding}
        onClick={()=>void findMentions()}>{finding ? "正在检索…" : "查找未链接提及"}</button>
      {searched && <p className="text-xs text-ink-500">本课程笔记中有 {mentions.length} 份候选，仅供核对</p>}
      {mentions.map(({file,snippet})=><button key={file.material_id} className="text-left" onClick={()=>n.open(file)}>
        <strong>{name(file)}</strong><span className="block text-xs text-ink-500">{snippet}</span></button>)}
    </>}
  </div>;
}
