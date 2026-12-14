import { useState } from "react";
import { Star, Trash2, Undo2 } from "lucide-react";
import { api } from "@/lib/api";
import type { LibraryChanges, MaterialItem } from "@/lib/types";

export function LibraryTools({ sid, materials, selected, setSelected, folder, setFolder, starred, setStarred,
  offline, refresh, report }: {
  sid: string; materials: MaterialItem[]; selected: string[]; setSelected: (ids: string[]) => void;
  folder: string; setFolder: (s: string) => void; starred: boolean; setStarred: (v: boolean) => void;
  offline: boolean; refresh: () => Promise<void>; report: (error: string | null) => void;
}) {
  const [trash, setTrash] = useState<MaterialItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState("");
  const [action, setAction] = useState<"folder" | "tags" | "display_name">("folder");
  const paths = new Set<string>();
  for (const m of materials) {
    const parts = m.folder?.split("/") ?? [];
    parts.forEach((_, i) => paths.add(parts.slice(0, i + 1).join("/")));
  }
  async function loadTrash() {
    try { setTrash((await api.listTrash(sid)).materials); }
    catch { report("回收站读取失败"); }
  }
  async function change(ids: string[], changes: LibraryChanges) {
    if (offline || busy || !ids.length) return;
    setBusy(true);
    report(null);
    try {
      await api.changeLibrary(sid, ids, changes);
      setInput("");
      setSelected([]);
      if (changes.folder !== undefined) setFolder(changes.folder || "*");
      if (changes.trashed === false) await loadTrash();
      await refresh();
    } catch (e) { report(e instanceof Error ? e.message : "操作失败"); }
    finally { setBusy(false); }
  }
  const allFavorite = selected.every(id => materials.find(m => m.material_id === id)?.favorite);
  return <div className="mb-2 space-y-2 text-xs">
    <div className="flex items-center gap-1">
      <select className="input min-w-0 flex-1 !py-1 !text-xs" aria-label="按文件夹筛选"
        value={folder} onChange={e => { setFolder(e.target.value); setSelected([]); }}>
        <option value="*">全部文件夹</option>
        <option value="">未归档</option>
        {[...paths].sort().map(path => <option key={path} value={path}>{path}</option>)}
      </select>
      <button title="只看收藏" aria-label="只看收藏" aria-pressed={starred} className="icon-btn"
        onClick={() => { setStarred(!starred); setSelected([]); }}><Star size={15} fill={starred ? "currentColor" : "none"} /></button>
      <button className="icon-btn" aria-label="回收站" title="回收站" aria-expanded={trash !== null}
        onClick={() => trash ? setTrash(null) : void loadTrash()}><Trash2 size={15} /></button>
    </div>
    {!offline && paths.size > 0 && <details>
      <summary className="cursor-pointer text-ink-500">拖入文件夹以移动</summary>
      <div className="mt-1 max-h-36 overflow-auto">
        {["", ...[...paths].sort()].map(path => <button key={path} type="button"
          className="block w-full truncate rounded px-2 py-1 text-left hover:bg-raised focus:bg-raised"
          onClick={() => { setFolder(path); setSelected([]); }}
          onDragOver={e => {
            if (!e.dataTransfer.types.includes("application/x-study-material")) return;
            e.preventDefault();
            e.currentTarget.focus({ preventScroll: true });
          }}
          onDrop={e => {
            e.preventDefault();
            const id = e.dataTransfer.getData("application/x-study-material");
            if (materials.some(m => m.material_id === id)) void change(selected.includes(id) ? selected : [id], { folder: path });
          }}>{path || "未归档"}</button>)}
      </div>
    </details>}
    {trash && <div className="rounded-lg border border-line bg-paper p-2">
      <div className="mb-1 flex justify-between">回收站 · {trash.length}<button onClick={() => setTrash(null)}>关闭</button></div>
      {trash.map(m => <div key={m.material_id} className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate" title={m.folder}>{m.display_name || m.filename}</span>
        <button className="btn-ghost btn-sm" disabled={offline || busy} onClick={() => void change([m.material_id], { trashed: false })}>
          <Undo2 size={12}/>恢复</button>
      </div>)}
    </div>}
    {!!selected.length && !offline && <fieldset disabled={busy} className="space-y-1 rounded-lg border border-line bg-paper p-2">
      <div className="flex justify-between text-clay-700">
        <span>已选 {selected.length} 份</span>
        <button onClick={() => void change(selected, { favorite: !allFavorite })}>{allFavorite ? "取消收藏" : "收藏"}</button>
        <button onClick={() => setSelected([])}>取消选择</button>
      </div>
      <div className="flex gap-1">
        <select aria-label="整理方式" className="bg-transparent" value={action}
          onChange={e => { setAction(e.target.value as typeof action); setInput(""); }}>
          <option value="folder">移到</option><option value="tags">设置标签</option>
          <option value="display_name" disabled={selected.length !== 1}>改名</option>
        </select>
        <input className="input min-w-0 flex-1 !p-1 !text-xs" aria-label="整理内容" value={input}
          onChange={e => setInput(e.target.value)} list={action === "folder" ? "library-paths" : undefined}
          placeholder={action === "folder" ? "重点/第三章" : action === "tags" ? "逗号分隔" : "显示名"} />
        <datalist id="library-paths">{[...paths].map(path => <option key={path} value={path}/>)}</datalist>
        <button className="text-clay-700" disabled={action === "display_name" && selected.length !== 1}
          onClick={() => void change(selected, action === "tags"
            ? { tags: input.split(/[,，]/).map(t => t.trim()).filter(Boolean) }
            : { [action]: input.trim() })}>应用</button>
      </div>
      <p className="text-[10px] text-ink-500">{action === "folder" ? "用 / 分层，留空移至未归档" :
        action === "tags" ? "替换所选资料的标签，留空清除" : "仅修改显示名，留空恢复原名"}</p>
    </fieldset>}
  </div>;
}
