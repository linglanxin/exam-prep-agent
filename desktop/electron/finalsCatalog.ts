import {promises as fs,createReadStream} from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";

export type SourceKind="audio"|"scope"|"lesson"|"practice"|"guide"|"sprint";
export interface Source {course:string; rel:string; kind:SourceKind; size:number; mtime:number; hash?:string; duplicate?:string}
export interface Catalog {label:string; subjects:string[]; files:Source[]; skipped:number}
export const groupKind=(n:string):SourceKind|undefined=>{
  const k=n.replace(/[\s_\-、.]/g,"").toLowerCase();
  return ({"01录音":"audio","02课件及习题":"lesson","03往年试卷":"practice","04ai":"guide"} as Record<string,SourceKind>)[k];
};
const supported=/\.(pdf|md|markdown|html?|pptx?|docx?|xlsx?|jpe?g|png|wav|m4a|mp3|flac|ogg|aac|opus)$/i;
const audio=/\.(wav|m4a|mp3|flac|ogg|aac|opus)$/i;
const omit=(name:string)=>name.startsWith(".")||name.startsWith("~$")||name==="__MACOSX"||/^(?:assets|images?|配图|插图)$/i.test(name);
const scopeName=/(?:考试范围|课堂范围|考核范围|复习提纲|考核提纲|考试大纲|考点说明|范围证据)/;
const canonical=(s:string)=>s.replace(/^\d+[_\s、.-]+/,"").trim().normalize("NFKC").toLowerCase();
export function safeChild(root:string,rel:string){
  if(!rel || rel.split(/[\\/]/).some(s=>!s||s==="."||s===".."||s.includes(":")) || path.isAbsolute(rel))throw Error("无效的资料路径");
  const f=path.resolve(root,...rel.split("/"));const part=path.relative(root,f);
  if(!part||part.startsWith(".."+path.sep)||part===".."||path.isAbsolute(part))throw Error("资料路径超出所选目录");return f;
}
export async function localFile(root:string,rel:string) {
  const f=safeChild(root,rel);if(!supported.test(f)||path.relative(f,await fs.realpath(f))!==""||!(await fs.lstat(f)).isFile())throw Error("原资料已移动或不可用，请重新扫描");return f;
}
export async function readCatalog(root:string,previous?:Catalog):Promise<Catalog>{
  if(path.parse(root).root===root || path.relative(root,await fs.realpath(root))!=="")throw Error("请选择期末资料夹，不要选择整个磁盘或链接");
  const files:Source[]=[],courses:string[]=[],first=await fs.readdir(root,{withFileTypes:true});let skipped=0,visited=first.length;
  if(visited>10000)throw Error("目录项目过多，请缩小范围");
  const prior=new Map(previous?.files.map(f=>[f.rel,f]));
  const readDirs=async(dir:string)=>{if(path.relative(dir,await fs.realpath(dir))!=="")throw Error("目录已替换，请重新选择"); const items=await fs.readdir(dir,{withFileTypes:true});visited+=items.length;if(visited>10000)throw Error("目录项目过多，请缩小范围");return items;};
  async function visit(course:string,dir:string,kind:SourceKind,depth=0){
    if(depth>20){skipped++;return;}
    for(const e of await readDirs(dir)){
      if(e.isSymbolicLink()||omit(e.name)){skipped++;continue;}
      const full=path.join(dir,e.name);
      if(e.isDirectory()){await visit(course,full,kind,depth+1);continue;}
      if(!e.isFile()||!supported.test(e.name)||(kind==="sprint"&&!/\.(md|markdown|html?|pdf)$/i.test(e.name))){skipped++;continue;}
      const st=await fs.lstat(full);if(!st.isFile()){skipped++;continue;}
      const rel=path.relative(root,full).split(path.sep).join("/");
      const actual=audio.test(e.name)?"audio":(kind==="audio"||kind==="lesson")&&scopeName.test(e.name)?"scope":kind==="audio"?"lesson":kind;
      files.push({course,rel,kind:actual,size:st.size,mtime:st.mtimeMs});
    }
  }
  // Probe only the expected immediate child names. Never enumerate unrelated classmates' or inbox directories.
  const slots=["01 录音","02 课件及习题","03 往年试卷","04 AI"];
  for(const e of first){
    if(!e.isDirectory()||e.isSymbolicLink()||omit(e.name)||e.name==="期末突击复习")continue;
    const dir=path.join(root,e.name);
    if(path.relative(dir,await fs.realpath(dir))!=="")continue;
    const found:string[]=[];
    for(const slot of slots){
      const sub=path.join(dir,slot);
      try{const st=await fs.lstat(sub);if(st.isDirectory()&&!st.isSymbolicLink()&&path.relative(sub,await fs.realpath(sub))==="")found.push(slot);}
      catch(err){if((err as NodeJS.ErrnoException).code!=="ENOENT")throw err;}
    }
    if(found.length<2)continue;
    courses.push(e.name);
    for(const slot of found)await visit(e.name,path.join(dir,slot),groupKind(slot)!);
  }
  const sprint=first.find(e=>e.name==="期末突击复习"&&e.isDirectory()&&!e.isSymbolicLink());
  if(sprint){const dir=path.join(root,sprint.name);for(const s of await readDirs(dir)){
    const matches=courses.filter(c=>canonical(c)===canonical(s.name));
    if(s.isDirectory()&&!s.isSymbolicLink()&&matches.length===1)await visit(matches[0],path.join(dir,s.name),"sprint");
  }}
  // Optional single-level collection of compiled guides. Match the complete stem, not loose course substrings.
  for(const collection of first){
    if(!collection.isDirectory()||collection.isSymbolicLink()||! /^(?:[\p{L}\p{N}-]{1,30}[_-])?期末完整复习资料$/u.test(collection.name))continue;
    const dir=path.join(root,collection.name);
    for(const entry of await readDirs(dir)){
      if(!entry.isFile()||entry.isSymbolicLink()||! /\.(pdf|md|markdown|html?)$/i.test(entry.name))continue;
      const stem=path.parse(entry.name).name;
      const matches=courses.filter(c=>[c+"_期末完整复习资料",c+"-期末完整复习资料"].includes(stem));
      if(matches.length!==1)continue;
      const stat=await fs.lstat(path.join(dir,entry.name));if(!stat.isFile())continue;
      files.push({course:matches[0],rel:collection.name+"/"+entry.name,kind:"guide",size:stat.size,mtime:stat.mtimeMs});
    }
  }
  files.sort((a,b)=>(a.kind==="sprint"?-1:0)-(b.kind==="sprint"?-1:0)||a.rel.localeCompare(b.rel,"zh-CN"));
  // Only read content for plausible duplicates. Reuse the digest for matching path, length and mtime.
  const buckets=new Map<string,Source[]>();
  for(const f of files){const k=JSON.stringify([f.course,f.size]);const bucket=buckets.get(k)||[];bucket.push(f);buckets.set(k,bucket);}
  for(const bucket of buckets.values())if(bucket.length>1){const same=new Map<string,string>();for(const f of bucket){
    const old=prior.get(f.rel);
    if(old?.hash&&old.size===f.size&&old.mtime===f.mtime)f.hash=old.hash;
    else {const p=await localFile(root,f.rel), h=createHash("sha256");for await(const data of createReadStream(p))h.update(data);const st=await fs.stat(p);if(st.size!==f.size||st.mtimeMs!==f.mtime)throw Error("扫描时文件发生变化，请再试");f.hash=h.digest("hex");}
    const key=f.hash!;if(same.has(key))f.duplicate=same.get(key);else same.set(key,f.rel);
  }}
  return {label:path.basename(root),subjects:courses.sort((a,b)=>a.localeCompare(b,"zh-CN")),files,skipped};
}
export function changes(before:Catalog|undefined,after:Catalog){
  const old=new Map(before?.files.map(f=>[f.rel,f]));let added=0,changed=0,unchanged=0;
  for(const f of after.files){const last=old.get(f.rel);if(!last)added++;else if(last.size===f.size&&last.mtime===f.mtime)unchanged++;else changed++;old.delete(f.rel);}
  return {added,changed,unchanged,removed:old.size};
}
