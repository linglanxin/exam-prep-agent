import {useState} from "react";
import {api} from "@/lib/api";
import {diffFolder,type Scan,type ImportFile} from "@/lib/materialFiles";
import {useStudyDialog} from "./studyDialog";

export function FolderReview({subject,offline,busy,commit}:{subject:string;offline:boolean;busy:boolean;commit:(entries:ImportFile[])=>void}) {
  const studyDialog = useStudyDialog();
  const [review,setReview]=useState<ReturnType<typeof diffFolder>>();
  const [checked,setChecked]=useState<number[]>([]);
  const [scanning,setScanning]=useState(false);
  const [error,setError]=useState("");
  const scan=window.desktopBridge?.scanFolder;
  if(!scan)return null;
  async function choose(){
    setScanning(true);setError("");setReview(undefined);
    try{
      const result=await scan!("choose") as Scan|null;
      if(!result)return;
      const {sources}=await api.folderSources(subject);
      const next=diffFolder(result,sources,offline);
      setReview(next);setChecked(next.rows.flatMap((r,i)=>r.kind==="新增"?[i]:[]));
    }catch(error){
      setError(String(error).includes("10000")?"扫描超过 10000 项，请选择较小的子目录。":"扫描未完成，请检查目录权限后重试。");
    }
    finally{setScanning(false);}
  }
  async function apply(){
    const entries=review?.rows.flatMap((r,i)=>r.entry&&checked.includes(i)?[r.entry]:[])||[];
    if(!entries.length)return;
    const updates=entries.filter(e=>e.replace).length;
    if(updates && !await studyDialog("确认版本更新","将更新 "+updates+" 份同路径资料。请确认选中的是原课程目录。旧版和旧题目可从回收站恢复。","应用变更"))return;
    commit(entries);setReview(undefined);
  }
  return <div className="study-actions space-y-1 text-xs">
    <button disabled={scanning||busy} onClick={()=>void choose()}>{scanning?"正在扫描…":"检查文件夹更新"}</button>
    {error && <p role="alert">{error}</p>}
    {review && <>
      <p>未变 {review.unchanged} · 待核对 {review.rows.length} · 跳过 {review.skipped}</p>
      <div className="max-h-48 overflow-auto">
        {review.rows.map((r,i)=><label key={i} className="block break-all py-1">
          {r.entry&&<input type="checkbox" checked={checked.includes(i)} onChange={e=>setChecked(e.target.checked?[...checked,i]:checked.filter(k=>k!==i))}/>}
          {r.kind} · {r.name}
        </label>)}
      </div>
      <div className="flex flex-wrap gap-1">
        <button onClick={()=>setChecked(review.rows.flatMap((r,i)=>r.entry?[i]:[]))}>全部选中</button>
        <button disabled={busy||!checked.length} onClick={()=>void apply()}>应用 {checked.length} 项</button>
        <button onClick={()=>setReview(undefined)}>取消</button>
      </div>
    </>}
  </div>;
}
