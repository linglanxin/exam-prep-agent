import {zip,strToU8,type Zippable} from "fflate";
import {fetchLocalBinary} from "./api";
import {parseNote,portable,type Index} from "./wiki";
import {isMarkdown} from "./materialFiles";
import type {MaterialItem} from "./types";

function exportFilename(item: MaterialItem, index: number) {
  const title = item.display_name || item.filename.replace(/\.[^.]+$/, "");
  const safeTitle = title.replace(/[\\/:*?"<>|#\[\]\x00-\x1f]/g, "_").slice(0, 90);
  const extension = isMarkdown(item.filename) ? ".md" : ".pdf";
  return (index + 1) + "-" + safeTitle + extension;
}

export async function exportVault(items: MaterialItem[], indexes: Index[]) {
  const notes = items.filter(item => isMarkdown(item.filename));
  if (!notes.length) throw Error("本课程没有已保存的 Markdown 笔记");
  const exported = items.map((item, index) => ({...item, filename: exportFilename(item, index)}));
  const available = exported.filter(item => isMarkdown(item.filename) || item.status === "ready");
  const files:Zippable=Object.create(null);
  const targets=new Set<string>();
  const issues:string[]=[];
  let size=0;
  async function read(id:string){
    const data=new Uint8Array(await fetchLocalBinary("/local/files/preview/"+id));
    size+=data.length;
    if(size>200*1024*1024)throw Error("笔记包超过 200 MB，请分开导出");
    return data;
  }
  for(const note of notes){
    const body=new TextDecoder().decode(await read(note.material_id));
    const pins=indexes.find(i=>i.material_id===note.material_id&&i.revision_id===note.revision_id)?.links;
    const {links}=parseNote(body,note,items,pins);
    const output=portable(body, links, available);
    files[exported.find(m=>m.material_id===note.material_id)!.filename]=strToU8(output.result);
    for(const link of links)if(link.target)targets.add(link.target);
    issues.push(...output.unresolved.map(label=>note.filename+" → "+label));
  }
  for (const item of available) {
    if (!targets.has(item.material_id) || isMarkdown(item.filename)) continue;
    files[item.filename]=[await read(item.material_id),{level:0}];
  }
  if(issues.length)files["未转换链接.txt"]=strToU8(issues.join("\n"));
  const bytes=await new Promise<Uint8Array>((resolve,reject)=>zip(files,(err,data)=>err?reject(err):resolve(data)));
  const a=document.createElement("a");
  a.download="课程笔记.zip";a.href=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:"application/zip"}));
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  return issues.length;
}
