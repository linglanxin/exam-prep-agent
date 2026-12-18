import {useEffect,useLayoutEffect,useRef,useState,type RefObject} from "react";
import {useVirtualizer} from "@tanstack/react-virtual";
import type {PDFDocumentProxy} from "pdfjs-dist";
import {PageOverlay,type RenderedPage,type usePdfTools} from "./PdfTools";

interface Book {
  doc:PDFDocumentProxy;
  width:number;
  zoom:number;
  tools:ReturnType<typeof usePdfTools>;
  canEdit:boolean;
  page:number;
}

function Leaf({doc,width,zoom,tools,canEdit,page,number}:Book & {number:number}) {
  const ref=useRef<HTMLCanvasElement>(null);
  const [rendered,setRendered]=useState<RenderedPage|null>(null);
  const [error,setError]=useState(false);
  const {rotation}=tools;
  useEffect(()=>{
    let alive=true;
    let cancel:(()=>void)|undefined;
    setRendered(null);setError(false);
    void doc.getPage(number).then(async pdf=>{
      const canvas=ref.current;
      if(!alive || !canvas) return;
      const angle=(pdf.rotate+rotation)%360;
      const base=pdf.getViewport({scale:1,rotation:angle});
      const viewport=pdf.getViewport({scale:Math.min(3,width/base.width)*zoom,rotation:angle});
      const ratio=Math.min(window.devicePixelRatio||1,2,8192/Math.max(viewport.width,viewport.height),
        Math.sqrt(12000000/(viewport.width*viewport.height)));
      canvas.width=Math.ceil(viewport.width*ratio);
      canvas.height=Math.ceil(viewport.height*ratio);
      canvas.style.width=viewport.width+"px";
      canvas.style.height=viewport.height+"px";
      const task=pdf.render({canvasContext:canvas.getContext("2d")!,viewport,transform:[ratio,0,0,ratio,0,0]});
      cancel=()=>task.cancel();
      await task.promise;
      if(alive) setRendered({page:pdf,viewport,rotation});
    }).catch(()=>{if(alive)setError(true);});
    return ()=>{alive=false;cancel?.();};
  },[doc,number,rotation,width,zoom]);
  return <div data-reader-page={number} className="relative mx-auto w-fit pb-4">
    <div className="pdf-surface relative">
      <canvas className="sheet block" ref={ref} style={{width:rendered?.viewport.width??width*zoom,height:rendered?.viewport.height??width*zoom*1.414}}/>
      {error && <span role="alert" className="absolute inset-4">第 {number} 页渲染失败</span>}
      {rendered && <PageOverlay tools={{...tools,rendered,needle:page===number?tools.needle:""}} canEdit={canEdit}/>}
    </div>
    <span className="block text-center text-xs text-ink-500">{number}</span>
  </div>;
}

export function ContinuousPdf({scroll,go,...book}:Book & {
  scroll:RefObject<HTMLDivElement|null>;go:(page:number)=>void;
}) {
  const {doc,width,zoom,page,tools}=book;
  const list=useVirtualizer({count:doc.numPages,getScrollElement:()=>scroll.current,
    estimateSize:()=>width*zoom*1.414+32,overscan:2,useAnimationFrameWithResizeObserver:true});
  const reported=useRef(0);
  const current=useRef(page);
  current.current=page;
  useLayoutEffect(()=>{
    list.measure();
    list.scrollToIndex(current.current-1,{align:"start"});
  },[doc,width,zoom,tools.rotation,list]);
  useLayoutEffect(()=>{
    if(page!==reported.current) list.scrollToIndex(page-1,{align:"start"});
    reported.current=page;
  },[page,list]);
  useEffect(()=>{
    const el=scroll.current;
    if(!el)return;
    function sync(){
      if(!el)return;
      const hit=list.getVirtualItemForOffset(el.scrollTop+Math.min(100,el.clientHeight/4));
      if(hit && hit.index+1!==current.current){
        reported.current=hit.index+1;
        go(hit.index+1);
      }
    }
    el.addEventListener("scrollend",sync);
    return ()=>el.removeEventListener("scrollend",sync);
  },[scroll,list,go]);
  return <div className="relative mx-auto shrink-0" style={{height:list.getTotalSize(),width:width*zoom}}>
    {list.getVirtualItems().map(v=><div key={v.key} data-index={v.index} ref={list.measureElement}
      className="absolute left-0 top-0 w-full" style={{transform:"translateY("+v.start+"px)"}}>
      <Leaf {...book} number={v.index+1}/>
    </div>)}
  </div>;
}
