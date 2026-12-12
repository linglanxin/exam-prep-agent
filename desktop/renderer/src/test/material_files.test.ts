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
