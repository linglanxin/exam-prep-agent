import {useEffect,useRef,useState} from "react";
import {api} from "@/lib/api";
import type {SubjectItem,MaterialCategory} from "@/lib/types";
import type {Schedule} from "@/lib/exams";
import {countdown} from "@/lib/exams";
import {canIndex,clean,evidenceToken,labels,readingStart,today,type Source,type Catalog} from "@/lib/finals";

type Preview={token:string;data:Catalog;changes:{added:number;changed:number;unchanged:number;removed:number}};
type Props={reader:string;subjects:SubjectItem[];exams:Schedule[];now:number;onLibraryChange:()=>Promise<void>};
const text=(e:unknown)=>e instanceof Error?e.message.replace(/^.*?Error: /,""):String(e);
const filename=(p:string)=>p.split("/").pop()!;
const category=(f:Source,confirmed:boolean):MaterialCategory=>f.kind==="scope"?(confirmed?"syllabus":"notes"):f.kind==="sprint"||f.kind==="guide"?"notes":f.kind==="practice"?(/试卷|真题|模拟卷/.test(filename(f.rel))?"exam_paper":"notes"):/作业|习题|练习/.test(filename(f.rel))?"examples":/教材/.test(filename(f.rel))?"textbook":"slides";

export default function FinalsWorkspace({reader,subjects,exams,now,onLibraryChange}:Props){
  const bridge=window.desktopBridge?.finals;
  const [catalog,setCatalog]=useState<Catalog|null>(null),[preview,setPreview]=useState<Preview|null>(null);
  const [active,setActive]=useState(""),[kind,setKind]=useState(""),[query,setQuery]=useState("");
  const [busy,setBusy]=useState(""),[message,setMessage]=useState(""),[error,setError]=useState("");
  const [confirmFile,setConfirmFile]=useState<Source|null>(null);
  const [checks,setChecks]=useState<Record<string,string>>({});
  const lock=useRef(false),uid=useRef(reader);uid.current=reader;
  const key="finals-confirmed-scope-v1:"+reader;
  useEffect(()=>{
    let live=true;
    setCatalog(null);setPreview(null);setConfirmFile(null);setActive("");setMessage("");setError("");
    try{setChecks(JSON.parse(localStorage.getItem(key)||"{}")||{});}catch{setChecks({});}
    if(bridge)void bridge("load",reader).then(r=>{if(live)setCatalog(r as Catalog|null);}).catch(e=>{if(live)setError(text(e));});
    return ()=>{live=false;};
  },[bridge,reader,key]);
  if(!bridge)return null;
  async function run(label:string,work:()=>Promise<void>){
    if(lock.current)return;lock.current=true;setBusy(label);setError("");setMessage("");
    try{await work();}catch(e){if(uid.current===reader)setError(text(e));}finally{lock.current=false;setBusy("");}
  }
  async function scan(op:"preview"|"refresh"){await run("正在本地扫描…",async()=>{
    setConfirmFile(null);setPreview(null);const r=await bridge!(op,reader) as Preview|null;
    if(uid.current===reader&&r)setPreview(r);
  });}
  const rows=catalog?.files||[],courses=catalog?.subjects||[];
  const plan=today(exams,now,subjects,courses);
  const firstUpcoming=plan.findIndex(r=>new Date(r.exam.exam_at).getTime()>now);
  const selected=courses.includes(active)?active:plan.find(r=>new Date(r.exam.exam_at).getTime()>now&&r.course)?.course||courses[0]||"";
  const courseFiles=rows.filter(f=>f.course===selected);
  const scopeFor=(course:string)=>rows.find(f=>f.course===course&&f.kind==="scope"&&evidenceToken(f)===checks[course]);
  const evidence=(course:string)=>scopeFor(course)?"范围来源已核对":rows.some(f=>f.course===course&&f.kind==="scope")?"有范围材料，待核对":"本次考试范围待补";
  function choose(course:string){setActive(course);setKind("");setQuery("");setConfirmFile(null);setMessage("");}
  async function open(f:Source){await run("正在打开…",async()=>{await bridge!("open",reader,f.rel);});}
  function confirmScope(value:string){
    const next={...checks,[selected]:value};try{localStorage.setItem(key,JSON.stringify(next));setChecks(next);}catch{setError("未能保存范围标记");}
  }
  async function index(f:Source){
    await run("正在建立本地索引…",async()=>{
      const bytes=await bridge!("read",reader,f.rel);
      if(!(bytes instanceof Uint8Array)||uid.current!==reader)throw Error("原件不可读取，请重新检查更新");
      const matches=subjects.filter(s=>clean(s.name)===clean(f.course));
      if(matches.length>1)throw Error("资料库中有重名课程，请先区分课程名称");
      const sid=matches[0]?.subject_id||(await api.createSubject({name:f.course})).subject_id;
      const file=new File([new Uint8Array(bytes)],filename(f.rel));
      // Never call the online ingestion mode, even while signed in. Offline PDF/MD are supported by 2.0.2.
      const started=await api.uploadMaterial(sid,file,undefined,category(f,scopeFor(f.course)?.rel===f.rel),catalog!.label+"/"+f.rel,false,undefined,true);
      let task=started;
      for(let i=0;i<180&&task.status!=="done"&&task.status!=="failed";i++){
        await new Promise(r=>setTimeout(r,1000));task=await api.getTaskStatus(started.task_id);
      }
      if(task.status!=="done")throw Error(task.error?.message||"仍在处理中，请稍后查看课程资料库");
      const result=task.stage==="changed"?"同路径已有另一版本，未覆盖；原件仍可在工作区打开。":task.stage==="duplicate"||task.stage==="matching_content"?"资料库已有相同内容，未重复导入。":"已存入课程资料库，可用本地搜索定位原文。";
      if(uid.current===reader){setMessage(result);setConfirmFile(null);await onLibraryChange();}
    });
  }
  return <section aria-label="期末工作区" className="card mb-5 space-y-3 p-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-serif text-lg font-semibold">期末工作区</h2>
    <p className="mt-1 text-sm text-ink-600">{catalog?catalog.label+" · "+courses.length+" 门课程":"选择包含各门课程的总文件夹，不必逐科搬运。"}</p></div>
    <div className="flex flex-wrap gap-2"><button className="btn-secondary" disabled={!!busy} onClick={()=>void scan("preview")}>{catalog?"更换期末文件夹":"选择期末文件夹"}</button>
    {catalog&&<button className="btn-secondary" disabled={!!busy} onClick={()=>void scan("refresh")}>检查资料更新</button>}</div></div>
    <p className="text-xs text-ink-500">仅在本机登记原件位置；不会改动原件、转写录音或调用 AI。文件由系统阅读器打开。</p>
    {busy&&<p role="status">{busy}</p>}{error&&<p role="alert" className="text-sm text-red-700">{error}</p>}{message&&<p role="status" className="text-sm">{message}</p>}
    {preview&&<div className="space-y-2 rounded border p-3"><h3 className="font-semibold">请核对导入预览：{preview.data.label}</h3>
    <p className="text-sm">{preview.data.subjects.join("、")}</p>
    <p className="text-sm">新增 {preview.changes.added} · 变更 {preview.changes.changed} · 未变化 {preview.changes.unchanged} · 原位置已不在 {preview.changes.removed} · 同内容副本 {preview.data.files.filter(f=>f.duplicate).length}</p>
    <details><summary>按课程预览来源</summary>{preview.data.subjects.map(c=><p key={c} className="my-1 text-xs">{c}：{Object.entries(labels).map(([k,v])=>v+" "+preview.data.files.filter(f=>f.course===c&&f.kind===k&&!f.duplicate).length).join(" · ")}</p>)}</details>
    <div className="flex gap-2"><button className="btn-primary" disabled={!!busy} onClick={()=>void run("保存本地目录…",async()=>{const c=await bridge("apply",reader,preview.token) as Catalog;if(uid.current===reader){setCatalog(c);setPreview(null);setMessage("目录已更新，原件未改动。");}})}>确认导入目录索引</button>
    <button disabled={!!busy} onClick={()=>setPreview(null)}>取消</button></div></div>}
    {catalog&&<>
    <h3 className="font-semibold">今天先复习什么</h3>
    {plan.length?<ol className="space-y-1 text-sm">{plan.map(({exam,course},n)=><li key={exam.exam_id} className="flex flex-wrap items-baseline gap-x-2">
      <strong>{new Date(exam.exam_at).getTime()<=now?"已开考":n===firstUpcoming?"先复习":n===firstUpcoming+1?"接下来":"提前准备"}</strong><span>{exam.exam_at.replace("T"," ").slice(5)} · {exam.title}</span>
      <span className="text-ink-500">{countdown(exam.exam_at,now,exam.end_at).label}</span>
      {course?<button className="text-clay-700 underline" onClick={()=>choose(course)}>{evidence(course)} · 查看资料</button>:<span>没有匹配的课程资料</span>}
    </li>)}</ol>:<p className="text-sm text-ink-600">暂无待考日程，可在「考试倒计时」导入考试表。资料仍可直接阅读。</p>}
    <div className="flex flex-wrap items-center gap-3"><label>课程 <select aria-label="期末课程" value={selected} onChange={e=>choose(e.target.value)}>{courses.map(c=><option key={c}>{c}</option>)}</select></label>
    <span className="text-sm">{evidence(selected)}</span>
    {readingStart(courseFiles)&&<button className="btn-secondary" disabled={!!busy} onClick={()=>void open(readingStart(courseFiles)!)}>打开首选复习资料</button>}</div>
    {courseFiles.some(f=>f.kind==="scope")&&<label className="block text-xs">我已核对的本次范围： <select aria-label="核对本次范围来源" value={scopeFor(selected)?checks[selected]:""} onChange={e=>confirmScope(e.target.value)}>
    <option value="">暂不确认</option>{courseFiles.filter(f=>f.kind==="scope"&&!f.duplicate).map(f=><option key={f.rel} value={evidenceToken(f)}>{filename(f.rel)}</option>)}</select></label>}
    <details key={selected}><summary className="cursor-pointer text-sm">浏览 {selected} 的资料与出处（{courseFiles.filter(f=>!f.duplicate).length} 份）</summary>
      <div className="my-2 flex flex-wrap gap-2"><select aria-label="期末资料类型" value={kind} onChange={e=>setKind(e.target.value)}><option value="">全部来源</option>{Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
      <input aria-label="筛选期末文件" className="input !h-8 !w-auto" placeholder="按文件名筛选" value={query} onChange={e=>setQuery(e.target.value)}/></div>
      <ul className="max-h-80 space-y-2 overflow-auto">{courseFiles.filter(f=>!f.duplicate&&(!kind||f.kind===kind)&&f.rel.toLowerCase().includes(query.toLowerCase())).map(f=><li key={f.rel} className="border-b border-line-soft pb-1 text-sm">
        <button className="text-left font-medium text-clay-700" disabled={!!busy} onClick={()=>void open(f)}>{filename(f.rel)}</button>
        {canIndex(f)&&<button className="ml-3 text-xs underline" disabled={!!busy} onClick={()=>{setConfirmFile(f);setError("");}}>加入可检索资料库</button>}
        <p className="break-all text-xs text-ink-500">{labels[f.kind]} · {f.rel}</p></li>)}</ul>
    </details>
    {confirmFile&&<div className="rounded border p-3 text-sm"><p>将「{filename(confirmFile.rel)}」复制到「{confirmFile.course}」的本地资料库，保留原件。只建立本地索引，不调用云端模型。{confirmFile.kind==="scope" && (scopeFor(confirmFile.course)?.rel===confirmFile.rel?"此文件将标记为已核对的范围材料。":"尚未核对的范围材料按参考笔记入库。")}</p>
    <button className="btn-secondary mt-2" disabled={!!busy} onClick={()=>void index(confirmFile)}>确认本地入库</button><button className="ml-3" disabled={!!busy} onClick={()=>setConfirmFile(null)}>取消</button></div>}
    </>}
  </section>;
}
