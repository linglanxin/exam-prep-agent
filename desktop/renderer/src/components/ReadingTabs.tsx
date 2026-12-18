import { ArrowLeft, Bookmark, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { MaterialItem } from "@/lib/types";
import { readerKey, readPreference, savePreference } from "@/lib/reading";

export function ReadingTabs({ scope, materials, active, page, back, open, focus, toggleFocus, onMarks, offline, compare }: {
  compare?: React.ReactNode;
  onMarks: (marks: number[]) => void; offline: boolean;
  scope: string; materials: MaterialItem[]; active: MaterialItem; page: number;
  back?: () => void; open: (m: MaterialItem, page?: number) => void;
  focus: boolean; toggleFocus: () => void;
}) {
  const [ids, setIds] = useState<string[]>(() => {
    const saved = readPreference<unknown>(scope + ":tabs", []);
    return Array.isArray(saved) ? saved.filter(id => typeof id === "string") : [];
  });
  const [closed, setClosed] = useState<string[]>([]);
  const [pins, setPins] = useState<string[]>(() => {
    const v = readPreference<unknown>(scope + ":pins", []);
    return Array.isArray(v) ? v : [];
  });
  const [list, setList] = useState(false);
  const [tick, setTick] = useState(0);
  const key = readerKey(scope, active) + ":bookmarks";
  const data = readPreference<unknown>(key, []);
  const marks: number[] = Array.isArray(data) ? data.filter(n => Number.isInteger(n) && n > 0 && n <= active.page_count) : [];
  const marked = marks.includes(page);
  useEffect(() => {
    setIds(old => {
      const keep = old.filter(id => materials.some(m => m.material_id === id));
      if (!keep.includes(active.material_id)) keep.push(active.material_id);
      return keep;
    });
    setList(false);
  }, [materials, active.material_id]);
  useEffect(() => { savePreference(scope + ":tabs", ids); }, [scope, ids]);
  function close(id: string) {
    const kept = ids.filter(i => i !== id);
    if (active.material_id === id) {
      const adjacent = materials.find(m => m.material_id === kept[Math.min(kept.length - 1, ids.indexOf(id))]);
      if (!adjacent) return;
      open(adjacent);
    }
    setClosed(prev => [...prev.slice(-9), id]);
    setIds(kept);
  }
  return <div className="relative flex h-9 shrink-0 items-center gap-1 border-b border-line bg-canvas px-1 text-xs">
    <button className="icon-btn" aria-label="返回上一个阅读位置" disabled={!back} onClick={back}><ArrowLeft size={14} /></button>
    <div className="flex flex-1 gap-1 overflow-x-auto">
      {[...ids].sort((a,b) => Number(pins.includes(b)) - Number(pins.includes(a))).map(id => {
        const m = materials.find(item => item.material_id === id);
        if (!m) return null;
        const current = id === active.material_id;
        return <div key={id} className={`flex shrink-0 items-center rounded-md px-1 ${current ? "bg-paper font-semibold text-clay-700" : "text-ink-500"}`}>
          <button className="max-w-32 truncate p-1.5" title={[m.folder, m.filename].filter(Boolean).join("/")}
            aria-current={current ? "page" : undefined} onClick={() => open(m)}>{m.display_name || m.filename}</button>
          {pins.includes(id) && <span title="已固定">●</span>}
          {!pins.includes(id) && ids.length > 1 && <button aria-label={"关闭 " + m.filename} onClick={() => close(id)}><X size={12} /></button>}
        </div>;
      })}
    </div>
    {closed.length > 0 && <button onClick={() => {
      const m = materials.find(m => m.material_id === closed.at(-1));
      setClosed(prev => prev.slice(0,-1));
      if (m) open(m);
    }}>重开</button>}
    {compare}
    <button disabled={offline} className="icon-btn" aria-label="本页书签" title="本页书签" aria-pressed={marked} onClick={() => {
      const next = marked ? marks.filter(p => p !== page) : [...marks, page].sort((a, b) => a - b);
      savePreference(key, next);
      onMarks(next);
      setTick(tick + 1);
    }}><Bookmark size={14} fill={marked ? "currentColor" : "none"} /></button>
    <button onClick={() => setList(!list)} aria-expanded={list}>书签 {marks.length}</button>
    <button className="p-1 text-clay-700" onClick={toggleFocus}>{focus ? "退出专注" : "专注"}</button>
    {list && <div className="absolute right-1 top-9 z-30 max-h-52 overflow-auto rounded-lg border border-line bg-paper p-2 shadow-card">
      <button className="mb-1 block border-b border-line pb-1" onClick={() => {
        const next = pins.includes(active.material_id) ? pins.filter(id => id !== active.material_id) : [...pins, active.material_id];
        setPins(next); savePreference(scope + ":pins", next);
      }}>{pins.includes(active.material_id) ? "取消固定标签" : "固定当前标签"}</button>
      {!marks.length && <p>点击书签图标标记当前页</p>}
      {marks.map(n => <button key={n} className="block w-full px-3 py-1 hover:bg-raised"
        onClick={() => { open(active, n); setList(false); }}>第 {n} 页</button>)}
    </div>}
  </div>;
}
