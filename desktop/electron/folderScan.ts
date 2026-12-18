import {dialog,ipcMain,type BrowserWindow} from "electron";
import {promises as fs} from "node:fs";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";

const limit=50*1024*1024;
const hash=(data:Buffer)=>createHash("sha256").update(data).digest("hex");
type Entry={root:string;file:string;digest:string};
async function read(root:string,file:string) {
  const real=await fs.realpath(file);
  if(path.relative(root,real).startsWith("..") || path.relative(file,real)!=="")throw Error();
  const info=await fs.lstat(file);
  if(!info.isFile() || info.size>limit)throw Error();
  const bytes=await fs.readFile(file);
  if(bytes.length>limit)throw Error();
  return bytes;
}

export function installScan(window:()=>BrowserWindow|null) {
  let entries=new Map<string,Entry>();
  const reset=()=>{entries=new Map();};
  ipcMain.handle("library:scan",async(event,op,id)=>{
    const win=window();
    if(!win || event.sender!==win.webContents || event.senderFrame!==event.sender.mainFrame)throw Error("窗口不可用");
    try{
      if(op==="read"){
        const saved=entries.get(id);
        if(!saved)throw Error();
        const bytes=await read(saved.root,saved.file);
        if(hash(bytes)!==saved.digest || entries.get(id)!==saved)throw Error();
        return bytes;
      }
      if(op!=="choose")throw Error();
      const selected=await dialog.showOpenDialog(win,{title:"选择需要检查更新的课程文件夹",properties:["openDirectory"]});
      if(selected.canceled)return null;
      reset();
      const current=entries;
      const root=selected.filePaths[0];
      if(!path.basename(root) || path.relative(root,await fs.realpath(root))!=="")throw Error();
      const files=[];
      const dirs=[root];
      let skipped=0;
      while(dirs.length){
        const dir=dirs.pop()!;
        if(entries!==current || path.relative(dir,await fs.realpath(dir))!=="")throw Error();
        for(const entry of await fs.readdir(dir,{withFileTypes:true})){
          if(entry.name.startsWith(".")||entry.name.startsWith("~$"))continue;
          const file=path.join(dir,entry.name);
          if(entry.isSymbolicLink()){skipped++;continue;}
          if(entry.isDirectory()){dirs.push(file);continue;}
          if(!entry.isFile() || !/\.(md|markdown|pdf|pptx?|docx?|png|jpe?g)$/i.test(file))continue;
          try{
            const digest=hash(await read(root,file));
            const key=randomUUID();
            current.set(key,{root,file,digest});
            files.push({id:key,digest,relativePath:path.relative(path.dirname(root),file).split(path.sep).join("/")});
          }catch{skipped++;}
        }
      }
      return {root:path.basename(root),files,skipped};
    }catch{throw Error("文件夹已失效或内容有变，请重新扫描");}
  });
  return reset;
}
