import {dialog,ipcMain,type BrowserWindow} from "electron";
import {createReadStream,promises as fs} from "node:fs";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";

const limit=50*1024*1024;
const hash=(data:Buffer)=>createHash("sha256").update(data).digest("hex");
type Entry={root:string;file:string;digest:string};
async function validate(root:string,file:string) {
  const real=await fs.realpath(file);
  const relative=path.relative(root,real);
  if(path.isAbsolute(relative) || relative===".." || relative.startsWith(".."+path.sep) || path.relative(file,real)!=="")throw Error();
  const info=await fs.lstat(file);
  if(!info.isFile() || info.size>limit)throw Error();
}
async function digestFile(root:string,file:string){
  await validate(root,file);
  const digest=createHash("sha256");
  let size=0;
  for await(const chunk of createReadStream(file)){
    size+=chunk.length;
    if(size>limit)throw Error();
    digest.update(chunk);
  }
  return digest.digest("hex");
}
async function read(root:string,file:string) {
  await validate(root,file);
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
      const before=entries;
      const selected=await dialog.showOpenDialog(win,{title:"选择需要检查更新的课程文件夹",properties:["openDirectory"]});
      if(selected.canceled || before!==entries)return null;
      reset();
      const current=entries;
      const label=path.basename(selected.filePaths[0]);
      const root=await fs.realpath(selected.filePaths[0]);
      if(!label || !path.basename(root))throw Error();
      let visited=0;
      const files=[];
      const dirs=[root];
      let skipped=0;
      while(dirs.length){
        const dir=dirs.pop()!;
        if(entries!==current)throw Error();
        let children;
        try {
          if(path.relative(dir,await fs.realpath(dir))!=="")throw Error();
          children=await fs.readdir(dir,{withFileTypes:true});
        } catch(error) {
          if(dir===root)throw error;
          skipped++;
          continue;
        }
        for(const entry of children){
          if(entries!==current)throw Error();
          if(++visited>10000)throw new RangeError("扫描超过 10000 项，请选择较小的子目录");
          if(entry.name.startsWith(".")||entry.name.startsWith("~$"))continue;
          const file=path.join(dir,entry.name);
          if(entry.isSymbolicLink()){skipped++;continue;}
          if(entry.isDirectory()){dirs.push(file);continue;}
          if(!entry.isFile() || !/\.(md|markdown|pdf|pptx?|docx?|png|jpe?g)$/i.test(file))continue;
          try{
            const digest=await digestFile(root,file);
            const key=randomUUID();
            current.set(key,{root,file,digest});
            files.push({id:key,digest,relativePath:[label,...path.relative(root,file).split(path.sep)].join("/")});
          }catch{skipped++;}
        }
      }
      if(entries!==current)throw Error();
      return {root:label,files,skipped};
    }catch(error){if(error instanceof RangeError)throw error;throw Error("文件夹已失效或内容有变，请重新扫描");}
  });
  return reset;
}
