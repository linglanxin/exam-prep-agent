import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { visit } from "unist-util-visit";
import type { MaterialItem } from "./types";

export interface Link {
  offset: number; label: string; target: string | null; anchor: string; context: string;
}
export interface Index {
  material_id: string; revision_id: string; editable: boolean; headings: string[]; links: Link[];
}
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);
const norm = (s: string) => s.trim().normalize("NFC").toLowerCase().replace(/\.md$|\.markdown$/, "");

export function candidates(label: string, source: Partial<MaterialItem>, materials: MaterialItem[], preferFolder = true) {
  if (!label && source.material_id) return materials.filter(m=>m.material_id===source.material_id);
  const matches = materials.filter(m => [m.filename,m.display_name || ""].some(name =>
    name && (norm(name) === norm(label) || norm([m.folder,name].filter(Boolean).join("/"))===norm(label))));
  const local = matches.filter(m => (m.folder || "") === (source.folder || ""));
  return preferFolder && local.length ? local : matches;
}

export function parseNote(body: string, source: Partial<MaterialItem>, materials: MaterialItem[], old: Link[] = []) {
  const links: Link[] = [];
  const headings: string[] = [];
  const tree = parser.parse(body);
  function binding(label:string, anchor:string, offset:number, context:string) {
    const previous = old.filter(l => l.label === label && l.anchor === anchor);
    const bound = previous.find(l => l.context === context) || previous.find(l => l.offset === offset)
      || (previous.length===1 ? previous[0] : undefined);
    const hits = candidates(label,source,materials);
    if (bound?.target) return bound.target;
    // A shifted occurrence with multiple previous bindings needs manual review.
    if (new Set(previous.map(l=>l.target)).size>1) return null;
    return hits.length===1 ? hits[0].material_id : null;
  }
  visit(tree, "heading", n => {
    const text: string[] = [];
    visit(n,"text", t => { text.push(t.value); });
    headings.push(text.join(""));
  });
  // Also understand relative Markdown links emitted by the single-note exporter.
  visit(tree, "link", node => {
    if (!node.url.startsWith("./") || !node.position) return;
    try {
      const [path,hash=""] = node.url.slice(2).split("#");
      const label=decodeURIComponent(path), anchor=decodeURIComponent(hash);
      if (!label || /[\\/:]/.test(label) || label==="..") return;
      const offset = node.position.start.offset!;
      const context=body.slice(Math.max(0,offset-32),node.position.end.offset!+32).slice(0,380);
      links.push({offset,label,anchor,context,target:binding(label,anchor,offset,context)});
    } catch { /* Ignore malformed URI escapes. */ }
  });
  visit(tree, "text", (node, _, parent) => {
    if (!node.position || parent?.type === "link" || parent?.type === "linkReference") return;
    const pos = node.position.start.offset!;
    const raw = body.slice(pos, node.position.end.offset);
    for (const m of raw.matchAll(/(?<!\\)\[\[([^\[\]\n|]+)(?:\|[^\]\n]*)?\]\]/g)) {
      const offset = pos + m.index!;
      const [name,...rest] = m[1].split("#");
      const label = name.trim(), anchor = rest.join("#").trim();
      if (!label && !anchor) continue;
      const context = body.slice(Math.max(0,offset-36),offset+m[0].length+36).slice(0,380);
      links.push({offset,label,anchor,context,target:binding(label,anchor,offset,context)});
    }
    for (const m of raw.matchAll(/\^([\w-]+)\s*$/g)) headings.push("^"+m[1]);
  });
  return {links:links.sort((a,b)=>a.offset-b.offset), headings};
}

export function renderLinks(body: string, links: Link[]) {
  let result = body;
  for (const l of [...links].sort((a,b)=>b.offset-a.offset)) {
    const match = /^\[\[([^\[\]\n|]+)(?:\|([^\]\n]*))?\]\]/.exec(body.slice(l.offset));
    if (!match) {
      const relative=/^\[([^\]\n]*)\]\(\.\/[^)\n]+\)/.exec(body.slice(l.offset));
      if (relative) result=result.slice(0,l.offset)+"["+relative[1]+"](#wiki-"+l.offset+")"+result.slice(l.offset+relative[0].length);
      continue;
    }
    const text = (match[2] || match[1]).replace(/([\\[\]*_<>])/g,"\\$1");
    result = result.slice(0,l.offset)+"["+text+"](#wiki-"+l.offset+")"+result.slice(l.offset+match[0].length);
  }
  return result;
}

export function portable(body: string, links: Link[], materials: MaterialItem[]) {
  const unresolved: string[] = [];
  let result = body;
  for (const l of [...links].sort((a,b)=>b.offset-a.offset)) {
    const target = materials.find(m=>m.material_id===l.target);
    const match = /^\[\[([^\[\]\n|]+)(?:\|([^\]\n]*))?\]\]/.exec(body.slice(l.offset));
    if (!target || candidates(target.filename,{},materials,false).length!==1) {
      unresolved.push(l.label); continue;
    }
    const relative = !match && /^\[([^\]\n]*)\]\(\.\/[^)\n]+\)/.exec(body.slice(l.offset));
    if (!match && !relative) { unresolved.push(l.label); continue; }
    const path = encodeURIComponent(target.filename).replace(/\(/g,"%28").replace(/\)/g,"%29");
    const text = relative ? relative[1] : (match![2] || l.label || l.anchor).replace(/([\\[\]])/g,"\\$1");
    const anchor = l.anchor ? "#"+encodeURIComponent(l.anchor).replace("%3D","=").replace(/\(/g,"%28").replace(/\)/g,"%29") : "";
    result = result.slice(0,l.offset)+"["+text+"](./"+path+anchor+")"+result.slice(l.offset+(relative || match!)[0].length);
  }
  return {result, unresolved};
}
