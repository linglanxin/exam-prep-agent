export const ACCEPT_MATERIALS = ".md,.markdown,.pdf,.pptx,.ppt,.docx,.doc,.png,.jpg,.jpeg,.zip";
const extensions = new Set(ACCEPT_MATERIALS.split(","));

export interface ImportFile {
  file: File;
  scanId?:string;
  copy?: boolean;
  replace?: { id: string; revision: string };
  relativePath?: string;
}

export function isMarkdown(name: string) {
  return /\.(md|markdown)$/i.test(name);
}

// Put 第一章, 第2章 and 第十章 in the same numeric sequence before appending new chapters.
function orderKey(entry: ImportFile) {
  const path = entry.relativePath || entry.file.name;
  return path.replace(/第\s*([零〇一二三四五六七八九十百\d]+)\s*(章|节|讲|单元|篇)/g,
    (_, number: string, unit: string) => {
      const digits = number.replace(/[零〇一二三四五六七八九]/g,
        (ch) => String(Math.max(0, "〇一二三四五六七八九".indexOf(ch))));
      const [hundreds, rest] = digits.includes("百") ? digits.split("百") : ["0", digits];
      const [tens, ones] = rest.includes("十") ? rest.split("十") : ["0", rest];
      return "第" + (Number(hundreds) * 100 + Number(tens || 1) * 10 + Number(ones)) + unit;
    });
}

const natural = new Intl.Collator("zh-CN", { numeric: true });

export function prepareFiles(entries: ImportFile[]) {
  const usable = entries.filter(({ file, relativePath }) =>
    extensions.has(file.name.slice(file.name.lastIndexOf(".")).toLowerCase()) &&
    !(relativePath || file.name).split("/").some(ignoreName)
  );
  if (entries.some((entry) => entry.relativePath)) {
    usable.sort((a, b) => natural.compare(orderKey(a), orderKey(b)));
  }
  return { usable, skipped: entries.length - usable.length };
}

function ignoreName(name: string) {
  return name.startsWith(".") || name.startsWith("~$") || name === "__MACOSX";
}

export async function droppedFiles(data: DataTransfer): Promise<ImportFile[]> {
  // Capture handles while the drop event is active. Chromium returns directory contents in batches.
  const entries = Array.from(data.items || [], (item) => item.webkitGetAsEntry?.()).filter(
    (entry): entry is FileSystemEntry => !!entry
  );
  if (!entries.some((entry) => entry.isDirectory)) {
    return Array.from(data.files, (file) => ({ file, relativePath: file.webkitRelativePath || undefined }));
  }

  const files: ImportFile[] = [];
  async function visit(entry: FileSystemEntry, prefix: string): Promise<void> {
    if (entry.isFile) {
      const file = await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail));
      files.push({ file, relativePath: prefix ? prefix + file.name : undefined });
    } else if (entry.isDirectory && !ignoreName(entry.name)) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      while (true) {
        const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
        if (!batch.length) break;
        for (const child of batch) await visit(child, prefix + entry.name + "/");
      }
    }
  }
  for (const entry of entries) await visit(entry, "");
  return files;
}

export interface FolderSource {material_id:string;revision_id:string;source:string;fingerprint:string}
export interface Scan {root:string;skipped:number;files:{id:string;digest:string;relativePath:string}[]}
export function diffFolder(scan:Scan,stored:FolderSource[],offline:boolean) {
  const rows:{name:string;kind:string;entry?:ImportFile}[]=[];
  let unchanged=0;
  const seen=new Set<string>();
  for(const item of scan.files){
    const name=item.relativePath;
    seen.add(name);
    const matches=stored.filter(s=>s.source===name);
    if(matches.some(s=>s.fingerprint===item.digest)){unchanged++;continue;}
    if(matches.length>1 || offline&&!/\.(md|markdown|pdf)$/i.test(name)){
      rows.push({name,kind:matches.length>1?"路径冲突":"离线跳过"});continue;
    }
    const old=matches[0];
    rows.push({name,kind:old?"更新":"新增",entry:{
      file:new File([],name.split("/").at(-1)!),scanId:item.id,relativePath:name,
      replace:old?{id:old.material_id,revision:old.revision_id}:undefined,
    }});
  }
  for(const {source} of stored)if(source.startsWith(scan.root+"/")&&!seen.has(source))
    rows.push({name:source,kind:"未找到 · 保留原件"});
  return {rows,unchanged,skipped:scan.skipped};
}
