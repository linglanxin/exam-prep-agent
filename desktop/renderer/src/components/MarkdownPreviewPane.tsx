import { BookOpen, Code2, ExternalLink } from "lucide-react";
import { readPreference, savePreference } from "@/lib/reading";
import { useEffect, useState, useRef } from "react";
import { fetchLocalBinary } from "@/lib/api";
import type { MaterialItem } from "@/lib/types";
import { MarkdownMath } from "./MarkdownMath";

import { renderLinks, type Index, type Link } from "@/lib/wiki";

interface Props {
  index?: Index;
  follow?: (src:Index,link:Link)=>void;
  jump?: {id:string;offset?:number;anchor?:string};
  consumed?: ()=>void;
  storageKey?: string;
  material: MaterialItem;
  onOpenRaw: () => void;
}

export function MarkdownPreviewPane({ material, onOpenRaw, storageKey, index, follow, jump, consumed }: Props) {
  const article = useRef<HTMLElement>(null);
  const [text, setText] = useState<string>();
  const [error, setError] = useState("");
  const [outline, setOutline] = useState(false);
  const [query, setQuery] = useState("");
  const [targets, setTargets] = useState<HTMLElement[]>([]);
  const [source, setSource] = useState(false);

  useEffect(() => {
    let active = true;
    fetchLocalBinary("/local/files/preview/" + material.material_id)
      .then((data) => {
        if (active) setText(new TextDecoder().decode(data));
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "读取 Markdown 失败");
      });
    return () => { active = false; };
  }, [material.material_id]);

  useEffect(() => {
    if (!outline || !article.current) return;
    const selector = query.trim() ? "h1,h2,h3,h4,h5,h6,p,li,pre,tr" : "h1,h2,h3,h4,h5,h6";
    const hits = Array.from(article.current.querySelectorAll<HTMLElement>(selector))
      .filter(el => el.textContent?.toLowerCase().includes(query.trim().toLowerCase()));
    setTargets(hits);
  }, [text, outline, query, source]);

  const scrollKey = storageKey + (source ? ":source" : ":read");
  useEffect(() => {
    if (storageKey && text && article.current) article.current.scrollTop = readPreference(scrollKey, 0);
  }, [text, storageKey, scrollKey]);

  const [warning,setWarning] = useState("");
  useEffect(() => {
    if (!jump || jump.id!==material.material_id || text===undefined || !article.current) return;
    if (source) {setSource(false);return;}
    if (jump.offset!==undefined && !index) return;
    const root = article.current;
    const anchor = jump.anchor || "";
    const matches = jump.offset!==undefined
      ? Array.from(root.querySelectorAll<HTMLElement>(`[data-wiki="${jump.offset}"]`))
      : anchor.startsWith("^") ? Array.from(root.querySelectorAll<HTMLElement>("p,li")).filter(el=>el.textContent?.trim().endsWith(anchor))
      : Array.from(root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")).filter(el=>el.textContent?.trim()===anchor);
    setWarning("");
    if (matches.length===1) {
      matches[0].scrollIntoView?.({block:"center"});
      matches[0].animate?.([{background:"#ffdc88"},{background:"transparent"}],1800);
    } else if (anchor || jump.offset!==undefined) setWarning("链接位置有变化或有重名标题，请在关联面板检查。");
    consumed?.();
  },[jump,material.material_id,text,index,source,consumed]);

  return (
    <div data-testid="markdown-preview-pane" className="flex h-full flex-col bg-paper">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium" title={material.filename}>{material.filename}</span>
        {!source && <button className="text-xs" onClick={() => setOutline(v => !v)}>目录与查找</button>}
        <button type="button" className="btn-ghost btn-sm shrink-0 !px-2" onClick={() => setSource(!source)}>
          {source ? <><BookOpen size={15} /> 阅读</> : <><Code2 size={15} /> 源码</>}
        </button>
        <button type="button" className="icon-btn" aria-label="打开原件" title="打开原件" onClick={onOpenRaw}>
          <ExternalLink size={16} />
        </button>
      </div>
      {warning && <p role="alert" className="px-3 text-xs text-clay-700">{warning}</p>}
      {outline && !source && <div className="max-h-52 overflow-auto border-b border-line bg-raised p-2 text-xs">
        <input type="search" placeholder="查找笔记正文" className="input !h-8 w-full" value={query}
          onChange={e => setQuery(e.target.value)} />
        {!targets.length && <p>{query ? "没有匹配的文字" : "笔记没有标题"}</p>}
        {targets.map((el,index) => <button className="block w-full truncate p-1 text-left hover:bg-paper"
          key={index} onClick={() => {
            setOutline(false);
            requestAnimationFrame(() => {
              el.scrollIntoView({block:"center"});
              el.animate?.([{background:"#ffdb83"},{background:"transparent"}],1500);
            });
          }}>{el.textContent}</button>)}
      </div>}
      <article ref={article} onScroll={e => { if (storageKey && text) savePreference(scrollKey, e.currentTarget.scrollTop); }} key={String(source)} className="min-h-0 flex-1 overflow-auto px-[6%] py-6">
        {error ? <p role="alert" className="text-cinnabar-600">{error}</p>
          : text === undefined ? <p role="status">正在读取笔记…</p>
          : source ? <pre className="whitespace-pre-wrap break-words font-mono text-[13px]">{text}</pre>
          : <MarkdownMath content={index ? renderLinks(text,index.links) : text}
            onWiki={offset=>{const link=index?.links.find(l=>l.offset===offset);if(index && link)follow?.(index,link);}} documentMode className="note-reader" />}
      </article>
    </div>
  );
}
