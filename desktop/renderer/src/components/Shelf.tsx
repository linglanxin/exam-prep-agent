import {useEffect,useState} from "react";
import {api} from "@/lib/api";
import type {LibraryHit,ShelfItem,SubjectItem} from "@/lib/types";
import {isMarkdown} from "@/lib/materialFiles";

const filters:Record<string,(m:ShelfItem)=>boolean>={
  全部资料:()=>true,最近阅读:m=>!!m.updated,收藏:m=>!!m.favorite,稍后阅读:m=>m.shelves.includes("稍后阅读"),
  未整理:m=>!m.chapter_id&&!m.folder&&!m.tags.length,笔记:m=>isMarkdown(m.filename)||m.category==="notes",
  有批注:m=>m.marks>0,回收站:m=>!!m.trashed,
};

export function Shelf({reader,subjects,open,refresh,browsing}:{browsing:(value:boolean)=>void;reader:string;subjects:SubjectItem[];
  open:(s:SubjectItem,hit:LibraryHit)=>void;refresh:()=>Promise<void>}) {
  const [items,setItems]=useState<ShelfItem[]>([]);
  const [tab,setTab]=useState("课程");
  const [filter,setFilter]=useState("");
  const [ids,select]=useState<string[]>([]);
  const [limit,setLimit]=useState(40);
  const [value,setValue]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [epoch,reload]=useState(0);
  useEffect(()=>{
    let active=true;
    api.overview(reader).then(r=>{if(active)setItems(r.items||[]);})
      .catch(()=>{if(active)setNotice("暂时无法读取资料列表，可直接打开课程。");});
    return ()=>{active=false;};
  },[reader,epoch]);
  function view(next:string,tag=""){
    browsing(next!=="课程");setTab(next);setFilter(tag);select([]);setLimit(40);setNotice("");
  }
  async function apply(action:Parameters<typeof api.organize>[2],name="",remove=false) {
    setBusy(true);
    try {
      const result=await api.organize(reader,ids,action,name,remove);
      setNotice("已整理 "+result.updated+" 份资料"); select([]);setValue("");reload(n=>n+1);
      if(action==="restore")await refresh();
    } catch(e){setNotice(e instanceof Error?e.message:"整理失败，请重试");}
    finally{setBusy(false);}
  }
  const active=items.filter(m=>!m.trashed);
  const options=[...new Set(active.flatMap(m=>[...m.shelves.map(s=>"合集 · "+s),...m.tags.map(t=>"标签 · "+t)]))].sort();
  const rows=items.filter(m=>!!m.trashed===(tab==="回收站") && filters[tab]?.(m) &&
    (!filter || (filter.startsWith("合集")?m.shelves:m.tags).includes(filter.slice(5))));
  const shown=rows.slice(0,limit);
  return <section className="mb-5 space-y-2" aria-label="跨课程资料">
    <div className="flex flex-wrap items-center gap-1 border-b border-line pb-2">
      {["课程",...Object.keys(filters)].map(name=><button key={name} className="reader-action text-sm"
        aria-pressed={tab===name} onClick={()=>view(name)}>{name}</button>)}
      <select aria-label="按合集或标签筛选" className="input ml-auto !h-8 !w-auto max-w-52 !text-xs" value={filter}
        onChange={e=>view("全部资料",e.target.value)}>
        <option value="">全部合集与标签</option>
        {options.map(v=><option key={v}>{v}</option>)}
      </select>
    </div>
    {notice && <p role="status" className="text-xs text-clay-700">{notice}</p>}
    {tab!=="课程"&&<div className="card overflow-hidden">
      <fieldset disabled={busy} className="study-actions flex flex-wrap items-center gap-2 bg-canvas p-3 text-xs">
        <button onClick={()=>select(ids.length?[]:shown.slice(0,500).map(m=>m.material_id))}>{ids.length?"取消选择":"选择已显示"}</button>
        <span>已选 {ids.length} / 共 {rows.length} 份</span>
        {!!ids.length && (tab==="回收站"?<button onClick={()=>void apply("restore")}>恢复</button>:<>
          <button onClick={()=>void apply("favorite","",ids.every(id=>rows.find(m=>m.material_id===id)?.favorite))}>
            {ids.every(id=>rows.find(m=>m.material_id===id)?.favorite)?"取消收藏":"收藏"}</button>
          <button onClick={()=>void apply("shelf","稍后阅读",tab==="稍后阅读")}>{tab==="稍后阅读"?"移出稍后阅读":"稍后阅读"}</button>
          <input className="input !h-8 !w-36 !text-xs" placeholder="合集名或标签" maxLength={60} value={value} onChange={e=>setValue(e.target.value)}/>
          <button disabled={!value.trim()} onClick={()=>void apply("shelf",value)}>加入合集</button>
          <button disabled={!value.trim()} onClick={()=>void apply("tag",value)}>添加标签</button>
          {filter && <button onClick={()=>void apply(filter.startsWith("合集")?"shelf":"tag",filter.slice(5),true)}>移出当前分组</button>}
        </>)}
      </fieldset>
      <div className="max-h-80 overflow-auto">
        {shown.map(m=>{
          const subject=subjects.find(s=>s.subject_id===m.subject_id);
          const id=m.material_id;
          const title=m.display_name||m.filename;
          return <div key={id} className="flex items-center gap-3 border-t border-line-soft px-4 py-2 hover:bg-raised">
            <input type="checkbox" aria-label={"选择 "+title} checked={ids.includes(id)} disabled={busy || (ids.length>=500&&!ids.includes(id))}
              onChange={e=>select(e.target.checked?[...ids,id]:ids.filter(k=>k!==id))}/>
            <button className="min-w-0 flex-1 text-left" disabled={!subject||!!m.trashed} onClick={()=>subject&&open(subject,{
              filename:title,material_id:id,subject_id:m.subject_id,preview_page_no:m.preview_page_no,snippet:""})}>
              <span className="block truncate text-sm font-medium">{m.favorite?"★ ":""}{title}</span>
              <span className="block truncate text-xs text-ink-500">{[subject?.name,m.folder,...m.tags.map(t=>"#"+t),...m.shelves].filter(Boolean).join(" · ")}</span>
            </button>
            <span className="text-xs text-ink-500">{m.marks?m.marks+" 条批注 · ":""}第 {m.preview_page_no} 页</span>
          </div>;
        })}
        {!rows.length&&<p className="p-4 text-sm text-ink-500">暂无资料</p>}
        {rows.length>limit&&<button className="btn-ghost w-full" onClick={()=>setLimit(n=>n+40)}>加载更多</button>}
      </div>
    </div>}
  </section>;
}
