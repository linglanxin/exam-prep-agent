import { expect, it } from "vitest";
import { droppedFiles, prepareFiles } from "@/lib/materialFiles";

it("drains all directory batches and orders mixed Chinese and Arabic chapter numbers", async () => {
  const note = (name: string) => ({
    name, isFile: true, file: (resolve: (file: File) => void) => resolve(new File(["note"], name)),
  });
  const directory = (name: string, batches: unknown[][]) => ({
    name, isDirectory: true,
    createReader: () => ({ readEntries: (resolve: (batch: unknown[]) => void) => resolve(batches.shift() || []) }),
  });
  const root = directory("复习", [
    [note("第十章.md"), note("第2章.md")],
    [directory("第一章", [[note("总结.md"), note("~$讲义.docx")]])],
  ]);
  const data = { items: [{ webkitGetAsEntry: () => root }] } as unknown as DataTransfer;
  const { usable, skipped } = prepareFiles(await droppedFiles(data));
  expect(skipped).toBe(1);
  expect(usable.map(({ relativePath }) => relativePath)).toEqual([
    "复习/第一章/总结.md", "复习/第2章.md", "复习/第十章.md",
  ]);
});

import {diffFolder} from "@/lib/materialFiles";
it("plans only changed and new files, never deleting absent originals",()=>{
  const scan={root:"课程",skipped:0,files:["a","b","c"].map(id=>({id,digest:id,relativePath:"课程/"+id+".pdf"}))};
  const sources=["a","b","d"].map(id=>({material_id:id,revision_id:"v1",source:"课程/"+id+".pdf",fingerprint:id==="b"?"old":id}));
  const {unchanged,rows}=diffFolder(scan,sources,false);
  expect(unchanged).toBe(1);
  expect(rows.map(r=>r.kind)).toEqual(["更新","新增","未找到 · 保留原件"]);
  expect(rows[0].entry?.replace).toEqual({id:"b",revision:"v1"});
  expect(rows[2].entry).toBeUndefined();
});
