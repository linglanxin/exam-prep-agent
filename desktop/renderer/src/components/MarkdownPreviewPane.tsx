import { BookOpen, Code2, ExternalLink } from "lucide-react";
import { readPreference, savePreference } from "@/lib/reading";
import { useEffect, useState, useRef } from "react";
import { fetchLocalBinary } from "@/lib/api";
import type { MaterialItem } from "@/lib/types";
import { MarkdownMath } from "./MarkdownMath";

interface Props {
  storageKey?: string;
  material: MaterialItem;
  onOpenRaw: () => void;
}

export function MarkdownPreviewPane({ material, onOpenRaw, storageKey }: Props) {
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
          : <MarkdownMath content={text} documentMode className="note-reader" />}
      </article>
    </div>
  );
}
