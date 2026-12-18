import {useEffect,useRef,useState} from "react";
import {api} from "@/lib/api";
import type {LibraryHit,MaterialItem,ShelfItem,SubjectItem} from "@/lib/types";
import {isMarkdown} from "@/lib/materialFiles";
import {ORDERED_CATEGORIES} from "./MaterialContextMenu";
import {useStudyDialog} from "./studyDialog";

export function Relations({reader,active,open,page,refresh}:{page:number;refresh:()=>Promise<void>;reader:string;active:MaterialItem;open:(s:SubjectItem,h:LibraryHit)=>void}){
  const studyDialog = useStudyDialog();
  const [ideas,suggest]=useState<Awaited<ReturnType<typeof api.suggestions>>>();
  const [busy,setBusy]=useState(false);
  const [scan,setScan]=useState<{page:number;text:string}>();
  const [undo,setUndo]=useState<{label:string;run:()=>Promise<unknown>}>();
  const [expanded,show]=useState(false);
  const [query,filter]=useState("");
  const [rows,setRows]=useState<ShelfItem[]>([]);
  const [courses,setCourses]=useState<SubjectItem[]>([]);
  const [edges,setEdges]=useState<Awaited<ReturnType<typeof api.relations>>["edges"]>([]);
  const [error,setError]=useState("");
  const [epoch,reload]=useState(0);
  const graph=useRef<HTMLDivElement>(null);
  const root=active.material_id;
  const navigate=useRef(open);
  navigate.current=open;
  useEffect(()=>{
    if(!expanded&&!ideas)return;
    let live=true;
    Promise.all([api.overview(reader),api.relations(reader),api.listSubjects()]).then(([all,links,list])=>{
      if(live){
        setRows(all.items.filter(m=>!m.trashed));setEdges(links.edges);setCourses(list.subjects);setError("");
      }
    }).catch(()=>{if(live)setError("读取关联失败");});
    return ()=>{live=false;};
  },[reader,expanded,epoch,ideas]);
  function jump(id:string){
    const m=rows.find(row=>row.material_id===id);
    const s=courses.find(c=>c.subject_id===m?.subject_id);
    if(m&&s&&id!==root)navigate.current(s,{material_id:id,filename:m.filename,subject_id:s.subject_id,
      preview_page_no:m.preview_page_no,snippet:""});
  }
  useEffect(()=>{
    const host=graph.current;
    if(!host||!expanded||!rows.length)return;
    let live=true;
    let dispose:()=>void;
    void import("cytoscape").then(({default:cytoscape})=>{
      if(!live)return;
      const ids=new Set([root]);
      for(let depth=0;depth<2;depth++){
        const start=new Set(ids);
        for(const e of edges)if(ids.size<80&&(start.has(e.source)||start.has(e.target))){
          ids.add(e.source);ids.add(e.target);
        }
      }
      const cy=cytoscape({container:host,elements:[
        ...rows.filter(m=>ids.has(m.material_id)).map(m=>({data:{id:m.material_id,label:(m.display_name||m.filename).slice(0,12)}})),
        ...edges.filter(e=>ids.has(e.source)&&ids.has(e.target)).map(e=>({data:e}))
      ],layout:{name:"concentric",concentric:n=>n.id()===root?1000:n.degree(),minNodeSpacing:36,padding:16},
      style:[{selector:"node",style:{label:"data(label)","font-size":11,color:"#49362d","background-color":"#879e86",width:20,height:20}},
        {selector:"node:selected",style:{"background-color":"#b6633e"}},
        {selector:"edge",style:{width:1.5,"line-color":"#bba79a"}}]});
      cy.getElementById(root).select();
      cy.on("tap","node",event=>jump(event.target.id()));
      dispose=()=>cy.destroy();
    }).catch(()=>{if(live)setError("图谱暂不可用，仍可使用链接列表");});
    return ()=>{live=false;dispose?.();};
  },[edges,expanded,rows,courses,root]);
  function label(m:ShelfItem) {
    return [courses.find(c=>c.subject_id===m.subject_id)?.name,m.folder,m.display_name||m.filename].filter(Boolean).join(" / ");
  }
  async function toggle(m:ShelfItem,remove=false) {
    if(!await studyDialog(remove?"移除双向关联":"建立双向关联",label(m)+"\n仅关联本机资料，不会扩大 AI 或外部工具的读取范围。",remove?"移除":"关联"))return;
    try{await api.relate(reader,root,m.material_id,remove);reload(n=>n+1);filter("");}
    catch{setError("关联变更失败，请重新打开资料");}
  }
  async function change(work:()=>Promise<unknown>,revert?:()=>Promise<unknown>,label="") {
    setBusy(true);setError("");
    try{
      await work();
      if(revert)setUndo({label,run:revert});
      await refresh();reload(n=>n+1);
    }catch(e){setError(e instanceof Error?e.message:"操作失败");}
    finally{setBusy(false);}
  }
  const links=edges.filter(e=>e.manual && [e.source,e.target].includes(root)).map(e=>e.source===root?e.target:e.source);
  return <section className="study-actions max-h-[55%] shrink-0 space-y-2 overflow-auto border-b border-line p-3 text-xs">
    <div className="flex flex-wrap gap-1">
      <button disabled={busy} onClick={()=>ideas?suggest(undefined):void change(async()=>suggest(await api.suggestions(root)))}>
        {ideas?"收起整理建议":"本地整理建议"}
      </button>
      {!isMarkdown(active.filename)&&active.revision_id&&<button disabled={busy} onClick={()=>void change(async()=>{
        const result=await api.scanPage(root,active.revision_id!,page);
        setScan({page,text:result.text});
      })}>识别本页文字</button>}
      {busy&&<span>本机处理中…</span>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {scan&&<details open><summary>第 {scan.page} 页 OCR · 已加入本地检索</summary>
      <p className="max-h-32 overflow-auto whitespace-pre-wrap">{scan.text}</p>
      <button onClick={()=>setScan(undefined)}>收起</button></details>}
    {undo&&<button disabled={busy} onClick={()=>void change(async()=>{await undo.run();setUndo(undefined);})}>撤销{undo.label}</button>}
    {ideas&&<fieldset disabled={busy} className="space-y-2 rounded-lg bg-raised p-2">
      <p>根据文件名与正文推荐，点击采纳</p>
      {ideas.category!==active.category&&<button onClick={()=>void change(()=>api.updateMaterial(root,{category:ideas.category}),
        ()=>api.updateMaterial(root,{category:active.category}),"分类")}>
        分类 · {ORDERED_CATEGORIES.find(c=>c.value===ideas.category)?.label}</button>}
      <div className="flex flex-wrap gap-1">
        {ideas.tags.filter(t=>!active.tags?.includes(t)).map(t=><button key={t} onClick={()=>void change(
          ()=>api.organize(reader,[root],"tag",t),()=>api.organize(reader,[root],"tag",t,true),"标签 "+t)}>＋ {t}</button>)}
      </div>
      {ideas.related.filter(r=>!links.includes(r.material_id)).map(r=>{
        const m=rows.find(x=>x.material_id===r.material_id);
        return m&&<button className="block w-full truncate text-left text-clay-700" key={m.material_id}
          onClick={()=>void toggle(m)}>关联 · {label(m)}（{r.common.join("、")}）</button>;
      })}
    </fieldset>}
    <button aria-expanded={expanded} onClick={()=>show(!expanded)}>{expanded?"收起图谱":"局部图谱与跨课程关联"}</button>
    {expanded&&<>
      <div ref={graph} className="h-44 rounded-lg border border-line bg-canvas" aria-label="两层关联图谱"/>
      <p className="text-ink-500">点击节点打开资料 · 最多 80 个节点</p>
      {rows.filter(m=>links.includes(m.material_id)).map(m=><div key={m.material_id} className="flex gap-1">
        <button className="min-w-0 flex-1 truncate text-left" onClick={()=>jump(m.material_id)}>{label(m)}</button>
        <button onClick={()=>void toggle(m,true)}>移除</button>
      </div>)}
      <input className="input !h-8 !text-xs" placeholder="输入课程、文件名或标签建立关联" value={query} onChange={e=>filter(e.target.value)}/>
      {query.trim()&&rows.filter(m=>m.material_id!==root&&!links.includes(m.material_id)
        &&(label(m)+" "+m.tags.join(" ")).toLowerCase().includes(query.trim().toLowerCase())).slice(0,30)
        .map(m=><button key={m.material_id} className="block w-full truncate py-1 text-left text-clay-700" onClick={()=>void toggle(m)}>＋ {label(m)}</button>)}
    </>}
  </section>;
}
