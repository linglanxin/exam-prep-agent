import {useStudyDialog} from "@/components/studyDialog";
import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { api } from "@/lib/api";
import type { Annotation, Rect } from "@/lib/reading";
import type { MaterialItem } from "@/lib/types";
import "./pdfTools.css";

export type RenderedPage = { page: PDFPageProxy; viewport: ReturnType<PDFPageProxy["getViewport"]>; rotation: number };
export type Draft = Omit<Annotation, "id" | "note"> & {id?:string;note?:string};
const colors={amber:"#fbbf2473",mint:"#34d39969",rose:"#fb71856b",sky:"#38bdf86b"};
type Mode = "平移" | "选字" | "框选";
type Target = { title: string; page: number };

export function rotateRect(rect: Rect, angle: number): Rect {
  let [x,y,w,h] = rect;
  for (let i = 0; i < (angle + 360) % 360; i += 90) [x,y,w,h] = [1-y-h, x, h, w];
  return [x,y,w,h];
}

function relative(box: DOMRect, bounds: DOMRect): Rect {
  const x = Math.max(0, (box.left - bounds.left) / bounds.width);
  const y = Math.max(0, (box.top - bounds.top) / bounds.height);
  return [x,y,Math.min(1-x, box.width / bounds.width), Math.min(1-y, box.height / bounds.height)];
}

export function usePdfTools(material: MaterialItem | null, reader?: string) {
  const [mode, setMode] = useState<Mode>("选字");
  const [rotation, setRotation] = useState(0);
  const [rendered, setRendered] = useState<RenderedPage | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [marks, setMarks] = useState<Annotation[]>([]);
  const [error, setError] = useState("");
  const [needle, setNeedle] = useState("");
  const id = material?.material_id;
  const revision = material?.revision_id;
  const target = {reader: reader || "", revision_id: revision || ""};
  const query = new URLSearchParams(target).toString();
  useEffect(() => {
    let live = true;
    setMarks([]); setDraft(null); setError("");
    if (id && reader && revision) {
      api.annotations(id, query).then(r => { if (live) setMarks(r.annotations); })
        .catch(() => { if (live) setError("批注读取失败"); });
    }
    return () => { live = false; };
  }, [id, reader, revision, query]);
  async function save(note: string,color:Annotation["color"]) {
    if (!id || !draft) return;
    try {
      const fresh = draft.id ? await api.editAnnotation(id,draft.id,{...target,color,note})
        : await api.annotate(id, {...target, ...draft, note,color});
      setMarks(items => draft.id ? items.map(m=>m.id===draft.id?fresh:m) : [...items, fresh]);
      setDraft(null); setError(""); window.getSelection()?.removeAllRanges();
    } catch { setError("未保存，请检查版本或缩短选区后重试"); }
  }
  async function remove(mark: Annotation) {
    if (!id) return;
    try {
      await api.removeAnnotation(id, mark.id, query);
      setMarks(items => items.filter(m => m.id !== mark.id));
    } catch { setError("批注删除失败"); }
  }
  return {mode,setMode,rotation,setRotation,rendered,setRendered,draft,setDraft,marks,save,remove,
    error,setError,needle,setNeedle,canWrite: !!reader && !!revision};
}
type Tools = ReturnType<typeof usePdfTools>;

export function PageOverlay({tools, canEdit}: {tools: Tools; canEdit: boolean}) {
  const {rendered, mode, marks, draft, setDraft, needle} = tools;
  const layer = useRef<HTMLDivElement>(null);
  const [textReady,setTextReady]=useState<RenderedPage|null>(null);
  const start = useRef<[number,number] | null>(null);
  const [box,setBox] = useState<Rect | null>(null);
  const [message,setMessage] = useState("");
  useEffect(() => {
    const el = layer.current;
    if (!el || !rendered) return;
    let live = true;
    let text: import("pdfjs-dist").TextLayer | undefined;
    el.replaceChildren();
    setMessage("");
    void (async () => {
      const {TextLayer} = await import("pdfjs-dist");
      if (!live) return;
      el.style.setProperty("--scale-factor", String(rendered.viewport.scale));
      text = new TextLayer({container: el, viewport: rendered.viewport,
        textContentSource: rendered.page.streamTextContent()});
      await text.render();
      if (!live) return;
      if (!el.textContent?.trim()) setMessage("此页没有可选文字，可切换框选");
      setTextReady(rendered);
    })().catch(() => { if (live) setMessage("未能读取文字层，可使用框选"); });
    return () => { live = false; text?.cancel(); el.replaceChildren(); };
  }, [rendered]);
  useEffect(()=>{
    const el=layer.current;
    if(!el || !rendered || rendered!==textReady) return;
    for(const span of el.querySelectorAll("span")){
      span.classList.toggle("reader-match",!!needle && !!span.textContent?.toLowerCase().includes(needle));
    }
    if(needle) el.querySelector(".reader-match")?.scrollIntoView({block:"nearest"});
  },[rendered,textReady,needle]);
  if (!rendered) return null;
  const page = rendered.page.pageNumber;
  const rotation = rendered.rotation;
  function select() {
    const sel = window.getSelection();
    const el = layer.current;
    if (!canEdit || mode !== "选字" || !el || !sel || sel.isCollapsed || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (!el.contains(range.commonAncestorContainer)) return;
    const bounds = el.parentElement!.getBoundingClientRect();
    // Browser range boxes can include extra font leading. Clip each run to PDF.js line metrics.
    const rects: Rect[] = [];
    for (const span of el.querySelectorAll("span")) {
      const node = span.firstChild;
      if (!node || node.nodeType !== Node.TEXT_NODE || !range.intersectsNode(node)) continue;
      const part = document.createRange();
      part.selectNodeContents(node);
      if (node === range.startContainer) part.setStart(node, range.startOffset);
      if (node === range.endContainer) part.setEnd(node, range.endOffset);
      if (part.collapsed) continue;
      const run = span.getBoundingClientRect();
      for (const r of part.getClientRects()) {
        const left = Math.max(r.left,run.left), top = Math.max(r.top,run.top);
        const w = Math.min(run.right,r.right)-left, h = Math.min(run.bottom,r.bottom)-top;
        if (w>0 && h>0) rects.push(relative(new DOMRect(left,top,w,h),bounds));
      }
    }
    const quote = sel.toString().trim();
    if (!quote || !rects.length) return;
    const prefix = range.cloneRange();
    prefix.selectNodeContents(el); prefix.setEnd(range.startContainer, range.startOffset);
    const suffix = range.cloneRange();
    suffix.selectNodeContents(el); suffix.setStart(range.endContainer, range.endOffset);
    setDraft({page,rotation,rects,quote,before:prefix.toString().slice(-80),after:suffix.toString().slice(0,80)});
  }
  function rectangle(rect: Rect, key: string, title: string, color:Annotation["color"]="amber") {
    const [x,y,w,h] = rect;
    return <span key={key} title={title} data-testid="reader-highlight" className="pointer-events-none absolute mix-blend-multiply"
      style={{backgroundColor:colors[color],left:x*100+"%",top:y*100+"%",width:w*100+"%",height:h*100+"%"}} />;
  }
  return <div className="absolute inset-0" onMouseUp={select}>
    <div ref={layer} className={"study-text " + (mode === "选字" ? "" : "pointer-events-none select-none")} />
    {message && <span className="pointer-events-none absolute left-1 top-1 bg-paper/90 px-1 text-xs text-ink-600">{message}</span>}
    {marks.filter(m => m.page === page).map(m => m.rects.map((r,i) =>
      rectangle(rotateRect(r, rotation-m.rotation), m.id+i, m.note,m.color)))}
    {mode === "框选" && canEdit && <div className="absolute inset-0 touch-none cursor-crosshair"
      onPointerDown={e => {
        e.currentTarget.setPointerCapture(e.pointerId); start.current = [e.clientX,e.clientY]; setBox(null);
      }}
      onPointerMove={e => {
        if (!start.current) return;
        const b = e.currentTarget.getBoundingClientRect();
        const [x,y] = start.current;
        const px = Math.max(b.left, Math.min(b.right,e.clientX)), py = Math.max(b.top,Math.min(b.bottom,e.clientY));
        setBox(relative(new DOMRect(Math.min(x,px),Math.min(y,py),Math.abs(px-x),Math.abs(py-y)),b));
      }}
      onPointerCancel={() => { start.current = null; setBox(null); }}
      onPointerUp={() => {
        start.current = null;
        if (box && box[2] > .002 && box[3] > .002) setDraft({page,rotation,rects:[box],quote:"",before:"",after:""});
        setBox(null);
      }} />}
    {box && rectangle(box,"box","")}
    {draft?.page === page && draft.rects.map((r,i) => rectangle(rotateRect(r,rotation-draft.rotation),"draft"+i,""))}
  </div>;
}

export function PdfTools({doc,tools,go,offline,excerpt,collect,crop}: {crop?:()=>boolean;collect?:(marks:Annotation[])=>void;excerpt?:(quote:string,page:number)=>void;doc: PDFDocumentProxy; tools: Tools; go:(page:number)=>void;offline:boolean}) {
  const studyDialog = useStudyDialog();
  const [more,setMore] = useState(false);
  const [panel, setPanel] = useState("");
  const [text,setText] = useState("");
  const [rows,setRows] = useState<Target[]>([]);
  const [notice,setNotice] = useState("");
  const [color,setColor]=useState<Annotation["color"]>("amber");
  const [note,setNote] = useState("");
  const [saving,setSaving] = useState(false);
  const sequence = useRef(0);
  const {marks,draft,mode,setMode,rotation,setRotation,setNeedle} = tools;
  useEffect(() => { setNote(draft?.note||""); setColor(draft?.color||"amber"); if (draft) setPanel(""); }, [draft]);
  useEffect(() => () => { sequence.current++; }, [doc]);
  async function load(kind: string) {
    const token = ++sequence.current;
    setPanel(kind); setRows([]); setNotice("读取中…");
    const found: Target[] = [];
    const q = text.trim().toLowerCase();
    setNeedle(kind === "查找" ? q : "");
    try {
      if (kind === "目录") {
        type Entries = Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>;
        async function walk(entries: Entries) {
          for (const entry of entries || []) {
            if (token !== sequence.current) return;
            const dest = typeof entry.dest === "string" ? await doc.getDestination(entry.dest) : entry.dest;
            if (dest?.length) {
              const index = typeof dest[0] === "number" ? dest[0] : await doc.getPageIndex(dest[0]);
              if (index >= 0 && index < doc.numPages) found.push({page:index+1,title:entry.title});
            }
            await walk(entry.items);
          }
        }
        await walk(await doc.getOutline());
      } else if (q) {
        for (let page=1;page<=doc.numPages;page++) {
          if (token !== sequence.current) return;
          const content = await (await doc.getPage(page)).getTextContent();
          const body = content.items.map(i => "str" in i ? i.str : "").join("");
          const at = body.toLowerCase().indexOf(q);
          if (at >= 0) found.push({page,title:body.slice(Math.max(0,at-18),at+q.length+36)});
        }
      }
      if (token === sequence.current) {
        setRows(found);
        setNotice(found.length ? "" : kind === "目录" ? "文档没有可跳转的目录" : "没有匹配的文字");
      }
    } catch { if (token === sequence.current) setNotice("读取失败，请重试"); }
  }
  function toggle(kind: string) {
    sequence.current++;
    setRows([]); setNotice(""); setNeedle("");
    if (kind === panel) setPanel("");
    else if (kind === "目录") void load(kind);
    else setPanel(kind);
  }
  const canEdit = !offline && tools.canWrite;
  return <div className="study-actions min-w-0 flex-1 text-xs text-ink-700"
    onKeyDown={e => e.stopPropagation()}>
    <button className="compact-tools reader-action" aria-expanded={more}
      onClick={()=>{setMore(!more);setPanel("");}}>{mode} · 工具 ▾</button>
    <div className={"reader-tool-list flex items-center gap-1 whitespace-nowrap"+(more?" expanded":"")}
      onClick={()=>setMore(false)}>
      {(["选字","平移","框选"] as const).map(m => <button key={m} className="reader-action" aria-pressed={mode===m}
        disabled={m==="框选" && !canEdit} onClick={() => setMode(m)}>{m}</button>)}
      <button className="reader-action" onClick={() => setRotation((rotation+90)%360)}>旋转</button>
      {["查找","目录","批注"].map(k => <button key={k} className="reader-action" aria-expanded={panel===k}
        onClick={() => toggle(k)}>{k}{k==="批注" ? " "+marks.length : ""}</button>)}
      {tools.error && <span role="alert">{tools.error}</span>}
    </div>
    {draft && canEdit && <form className="absolute inset-x-1 top-full flex flex-wrap gap-1 rounded-lg border border-line bg-paper p-2 shadow-float" onSubmit={async e => {
      e.preventDefault(); setSaving(true); await tools.save(note,color); setSaving(false);
    }}>
      <span className="self-center">第 {draft.page} 页</span>
      <input className="input min-w-0 flex-1 !h-7 !text-xs" value={note} aria-label="批注内容" maxLength={4000}
        onChange={e=>setNote(e.target.value)} placeholder="添加备注（可选）" />
      <select aria-label="高亮颜色" value={color} onChange={e=>setColor(e.target.value as Annotation["color"])}>
        <option value="amber">琥珀黄</option><option value="mint">薄荷绿</option>
        <option value="rose">玫瑰红</option><option value="sky">天蓝</option>
      </select>
      {crop && !draft.id && !draft.quote && <button type="button" onClick={()=>{
        if(crop())tools.setDraft(null);
        else tools.setError("请回到框选页并重新框选");
      }}>截图提问</button>}
      {excerpt && <button type="button" onClick={()=>{excerpt(draft.quote,draft.page);tools.setDraft(null);}}>摘到笔记</button>}
      <button disabled={saving} className="text-clay-700">{draft.id?"保存修改":"保存高亮"}</button>
      <button type="button" onClick={() => tools.setDraft(null)}>取消</button>
    </form>}
    {panel && <div className="absolute inset-x-1 top-full max-h-60 overflow-auto rounded-lg border border-line bg-paper p-2 shadow-card">
      {panel==="查找" && <form className="mb-1 flex gap-2" onSubmit={e=>{e.preventDefault();void load("查找");}}>
        <input type="search" autoFocus className="input min-w-0 flex-1 !h-8" aria-label="在文档中查找"
          value={text} onChange={e=>setText(e.target.value)} />
        <button disabled={!text.trim()}>搜索全文</button>
      </form>}
      {notice}
      {rows.map((r,i)=><button key={i} className="block w-full truncate p-1 text-left hover:bg-raised"
        onClick={()=>{go(r.page);setPanel("");}}>第 {r.page} 页 · {r.title}</button>)}
      {panel==="批注" && canEdit && collect && marks.length>0 && <button
        onClick={()=>{collect([...marks].sort((a,b)=>a.page-b.page));setPanel("");}}>汇总到笔记</button>}
      {panel==="批注" && (!marks.length ? "选中文字或框选区域后保存高亮" : marks.map(m =>
        <div className="flex gap-2 p-1" key={m.id}>
          <button className="min-w-0 flex-1 truncate text-left hover:bg-raised" title={m.quote}
            onClick={()=>{go(m.page);setPanel("");}}>第 {m.page} 页 · {m.note || m.quote || "框选区域"}</button>
          {canEdit && <button onClick={()=>tools.setDraft(m)}>编辑</button>}
          {canEdit && <button onClick={async()=>{if(await studyDialog("删除批注","这条批注删除后无法恢复。","删除")) void tools.remove(m);}}>删除</button>}
        </div>))}
    </div>}
  </div>;
}
