import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { api } from "@/lib/api";
import type { LibraryHit, SubjectItem } from "@/lib/types";

export function LibrarySearch({ subjects, onOpen }: {
  subjects: SubjectItem[];
  onOpen: (subject: SubjectItem, hit: LibraryHit) => void;
}) {
  const [text, setText] = useState("");
  const [hits, setHits] = useState<LibraryHit[]>([]);
  const [notice, setNotice] = useState("");
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    setBusy(!!text.trim());
    setNotice("");
    if (!text.trim()) return;
    const timer = setTimeout(async () => {
      try {
        const result = await api.searchLibrary(text.trim(), undefined, offset, true);
        if (!current) return;
        setTotal(result.total);
        setHits(old => offset ? [...old, ...result.hits] : result.hits);
        if (!result.hits.length) setNotice("没有匹配的资料，试试更短的关键词。");
      } catch {
        if (current) setNotice("暂时无法检索本地资料。");
      } finally { if (current) setBusy(false); }
    }, offset ? 0 : 240);
    return () => { current = false; clearTimeout(timer); };
  }, [text, offset, retry]);
  return <section className="mb-6 overflow-hidden rounded-xl border border-line bg-paper">
    <label className="flex items-center gap-3 px-4">
      <Search size={17} className="text-clay-600" />
      <input type="search" aria-label="搜索全部资料" value={text} onChange={e => {setText(e.target.value); setOffset(0); setHits([]); setTotal(0);}}
        className="h-12 min-w-0 flex-1 bg-transparent text-sm outline-none"
        placeholder="跨课程搜索文件名、标签和正文" />
    </label>
    {notice && <p role="status" className="px-4 pb-3 text-xs">{notice}</p>}
    <div className="max-h-72 overflow-auto">
      {hits.map(hit => {
        const course = subjects.find(s => s.subject_id === hit.subject_id);
        return course && <button key={hit.material_id + ":" + hit.preview_page_no} type="button" onClick={() => onOpen(course, hit)}
          className="block w-full border-t border-line px-4 py-3 text-left hover:bg-raised">
          <span className="block truncate text-sm font-semibold">{hit.filename}</span>
          <span className="block truncate text-xs text-ink-500">{course.name} · 第 {hit.preview_page_no} 页　{hit.snippet}</span>
        </button>;
      })}
    </div>
    {(total > 0 || busy) && <div className="flex items-center gap-3 px-4 py-2 text-xs text-ink-500" role="status">
      已显示 {hits.length} / {total} 条
      {busy ? "检索中…" : hits.length < total && <button type="button" className="btn-secondary btn-sm"
        onClick={() => offset === hits.length ? setRetry(n => n+1) : setOffset(hits.length)}>加载更多</button>}
    </div>}
  </section>;
}
