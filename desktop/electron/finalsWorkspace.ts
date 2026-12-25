import {app,dialog,ipcMain,shell,type BrowserWindow} from "electron";
import path from "node:path";
import {promises as fs} from "node:fs";
import {createHash,randomUUID} from "node:crypto";
import {readCatalog,changes,localFile,type Catalog} from "./finalsCatalog";

interface Saved {version:1;root:string;data:Catalog}
export function installFinals(win:()=>BrowserWindow|null){
  const drafts=new Map<string,{reader:string;state:Saved}>();
  let generation=0;
  const reset=()=>{generation++;drafts.clear();};
  const name=(reader:string)=>path.join(app.getPath("userData"),"finals-"+createHash("sha256").update(reader).digest("hex")+".json");
  async function load(reader:string):Promise<Saved|undefined>{
    try{const raw=JSON.parse(await fs.readFile(name(reader),"utf8"));if(raw.version!==1||!path.isAbsolute(raw.root)||!Array.isArray(raw.data?.files)||!Array.isArray(raw.data?.subjects))throw Error("版本不支持");return raw;}
    catch(e){if((e as NodeJS.ErrnoException).code==="ENOENT")return undefined;throw Error("工作区索引无法读取");}
  }
  ipcMain.handle("finals:workspace",async(event,op,reader,value)=>{
    const w=win(),epoch=generation;
    if(!w||event.sender!==w.webContents||event.senderFrame!==event.sender.mainFrame||typeof reader!=="string"||!reader.trim()||reader.length>160)throw Error("窗口或读者无效");
    const saved=await load(reader);
    if(op==="load")return saved?.data??null;
    if(op==="preview"||op==="refresh"){
      let candidate=saved?.root;
      if(op==="preview"){
        const chosen=await dialog.showOpenDialog(w,{title:"选择与课程文件夹同级的期末资料根目录",properties:["openDirectory"]});
        if(chosen.canceled||!chosen.filePaths[0])return null;
        candidate=await fs.realpath(chosen.filePaths[0]);
      }
      if(!candidate)throw Error("请先选择期末资料根目录");
      const root=candidate,old=saved?.root===root?saved.data:undefined,data=await readCatalog(root,old);
      if(!data.subjects.length)throw Error("未找到课程目录：请选择包含课程文件夹的上一级，每科至少有两个规定的分类目录。");
      if(epoch!==generation)throw Error("窗口已更新，请重新扫描");
      const token=randomUUID();drafts.clear();drafts.set(token,{reader,state:{version:1,root,data}});
      return {token,data,changes:changes(old,data)};
    }
    if(op==="apply"){
      const d=drafts.get(value);if(!d||d.reader!==reader||epoch!==generation)throw Error("预览已过期，请重新扫描");
      const dest=name(reader),temp=dest+"."+randomUUID()+".tmp";
      try{await fs.writeFile(temp,JSON.stringify(d.state),{flag:"wx"});if(epoch!==generation)throw Error("窗口已更新");await fs.rename(temp,dest);}
      finally{await fs.unlink(temp).catch(()=>{});}
      drafts.delete(value);return d.state.data;
    }
    if(op==="open"||op==="read"){
      const f=saved?.data.files.find(x=>x.rel===value);
      if(!f||!saved)throw Error("该文件不在已确认的目录索引中");
      const p=await localFile(saved.root,f.rel),st=await fs.stat(p);
      if(st.mtimeMs!==f.mtime||st.size!==f.size)throw Error("原文件已变，请先检查更新");
      if(op==="open"){
        const msg=await shell.openPath(p);if(msg)throw Error("系统未能打开此格式，请检查默认阅读器");return true;
      }
      if(!/\.(md|markdown|pdf)$/i.test(f.rel)||f.size>50*1024*1024)throw Error("仅限不超过 50 MB 的 Markdown 或 PDF");
      const bytes=await fs.readFile(p),end=await fs.stat(p);
      if(bytes.length!==f.size||end.mtimeMs!==f.mtime||epoch!==generation)throw Error("文件已改变，请重新扫描");
      return bytes;
    }
    throw Error("不支持的工作区操作");
  });
  return reset;
}
