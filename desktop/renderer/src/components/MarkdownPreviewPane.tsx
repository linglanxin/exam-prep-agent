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

  const scrollKey = storageKey + (source ? ":source" : ":read");
  useEffect(() => {
    if (storageKey && text && article.current) article.current.scrollTop = readPreference(scrollKey, 0);
  }, [text, storageKey, scrollKey]);

  return (
    <div data-testid="markdown-preview-pane" className="flex h-full flex-col bg-paper">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium" title={material.filename}>{material.filename}</span>
        <button type="button" className="btn-ghost btn-sm shrink-0 !px-2" onClick={() => setSource(!source)}>
          {source ? <><BookOpen size={15} /> 阅读</> : <><Code2 size={15} /> 源码</>}
        </button>
        <button type="button" className="icon-btn" aria-label="打开原件" title="打开原件" onClick={onOpenRaw}>
          <ExternalLink size={16} />
        </button>
      </div>
      <article ref={article} onScroll={e => { if (storageKey && text) savePreference(scrollKey, e.currentTarget.scrollTop); }} key={String(source)} className="min-h-0 flex-1 overflow-auto px-[6%] py-6">
        {error ? <p role="alert" className="text-cinnabar-600">{error}</p>
          : text === undefined ? <p role="status">正在读取笔记…</p>
          : source ? <pre className="whitespace-pre-wrap break-words font-mono text-[13px]">{text}</pre>
          : <MarkdownMath content={text} documentMode className="note-reader" />}
      </article>
    </div>
  );
}
