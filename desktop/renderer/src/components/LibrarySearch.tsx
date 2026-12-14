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
  useEffect(() => {
    let current = true;
    setHits([]);
    setNotice("");
    if (!text.trim()) return;
    const timer = setTimeout(async () => {
      try {
        const result = await api.searchLibrary(text.trim());
        if (!current) return;
        setHits(result.hits);
        if (!result.hits.length) setNotice("没有匹配的资料，试试更短的关键词。");
      } catch {
        if (current) setNotice("暂时无法检索本地资料。");
      }
    }, 240);
    return () => { current = false; clearTimeout(timer); };
  }, [text]);
  return <section className="mb-6 overflow-hidden rounded-xl border border-line bg-paper">
    <label className="flex items-center gap-3 px-4">
      <Search size={17} className="text-clay-600" />
      <input type="search" aria-label="搜索全部资料" value={text} onChange={e => setText(e.target.value)}
        className="h-12 min-w-0 flex-1 bg-transparent text-sm outline-none"
        placeholder="跨课程搜索文件名、标签和正文" />
    </label>
    {notice && <p role="status" className="px-4 pb-3 text-xs">{notice}</p>}
    <div className="max-h-72 overflow-auto">
      {hits.map(hit => {
        const course = subjects.find(s => s.subject_id === hit.subject_id);
        return course && <button key={hit.material_id} type="button" onClick={() => onOpen(course, hit)}
          className="block w-full border-t border-line px-4 py-3 text-left hover:bg-raised">
          <span className="block truncate text-sm font-semibold">{hit.filename}</span>
          <span className="block truncate text-xs text-ink-500">{course.name} · 第 {hit.preview_page_no} 页　{hit.snippet}</span>
        </button>;
      })}
    </div>
  </section>;
}
