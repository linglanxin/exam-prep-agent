import {StrictMode} from "react";
import {useStudyDialog} from "@/components/studyDialog";
import {act, render, renderHook} from "@testing-library/react";
import {beforeEach, afterEach, expect, it, vi} from "vitest";
import {useNotes} from "@/components/NoteDesk";
import {MarkdownMath} from "@/components/MarkdownMath";
import {api} from "@/lib/api";
import type {MaterialItem} from "@/lib/types";

vi.mock("@/lib/api",()=>({
  api:{notes:vi.fn(),saveNote:vi.fn()},
  fetchLocalBinary:async (path:string)=>new TextEncoder().encode("body"+path.slice(-1))
}));
const files = ["A","B","C"].map(id=>({
  material_id:id, revision_id:"r1", filename:id+".md", editable:id!=="C", links:[], headings:[]
}));
const saved = (id:string)=>({material_id:id, revision_id:"r2", filename:id+".md"} as MaterialItem);
const save = vi.mocked(api.saveNote);
const materials = files as unknown as MaterialItem[];
async function mount() {
  const view=renderHook(()=>useNotes("course","scope",materials,false,vi.fn(),async()=>{}));
  await act(async()=>{await Promise.resolve();});
  await act(async()=>{await view.result.current.select("A");});
  expect(view.result.current.draft.id).toBe("A");
  return view.result;
}
const tick=()=>act(async()=>{await vi.advanceTimersByTimeAsync(1500);});
beforeEach(()=>{
  localStorage.clear();
  vi.useFakeTimers();
  vi.mocked(api.notes).mockResolvedValue({notes:files});
  save.mockReset().mockResolvedValue(saved("A"));
});
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();});

it("pauses autosave during discard and never writes B into A",async()=>{
  const n=await mount();
  act(()=>n.current.change({...n.current.draft,body:"editA"}));
  const show=HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal=vi.fn();
  try {
    let pending!:Promise<void>;
    act(()=>{pending=n.current.select("B");});
    await tick();
    expect(save).not.toHaveBeenCalled();
    const dialog=document.querySelector("dialog")!;
    await act(async()=>{
      dialog.returnValue="ok";
      dialog.dispatchEvent(new Event("close"));
      await pending;
    });
    expect(n.current.draft).toMatchObject({id:"B",body:"bodyB"});
    await tick();
    expect(save).not.toHaveBeenCalled();
  } finally {HTMLDialogElement.prototype.showModal=show;}
});

it("resumes autosave after cancelling a switch",async()=>{
  const n=await mount();
  act(()=>n.current.change({...n.current.draft,body:"keep"}));
  const show=HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal=vi.fn();
  try {
    let pending!:Promise<void>;
    act(()=>{pending=n.current.select("B");});
    await tick();
    expect(save).not.toHaveBeenCalled();
    await act(async()=>{
      document.querySelector("dialog")!.dispatchEvent(new Event("close"));
      await pending;
    });
    await tick();
    expect(save).toHaveBeenCalledWith("course","A",expect.objectContaining({body:"keep"}));
  } finally {HTMLDialogElement.prototype.showModal=show;}
});

it("isolates slow saves and retains newer edits to the same note",async()=>{
  const n=await mount();
  let finish!:(m:MaterialItem)=>void;
  save.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  act(()=>n.current.change({...n.current.draft,body:"one"}));
  await tick();
  await act(async()=>n.current.select("B"));
  expect(n.current.draft.id).toBe("A");
  act(()=>n.current.change({...n.current.draft,body:"two"}));
  await act(async()=>finish(saved("A")));
  await tick();
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenNthCalledWith(1,"course","A",expect.objectContaining({body:"one",expected_revision:"r1"}));
  expect(save).toHaveBeenNthCalledWith(2,"course","A",expect.objectContaining({body:"two",expected_revision:"r2"}));
});

it("opens imported Markdown without writing until edited",async()=>{
  const n=await mount();
  await act(async()=>n.current.select("C"));
  await tick();
  expect(save).not.toHaveBeenCalled();
  expect(n.current.draft.importId).toBe("C");
  act(()=>n.current.change({...n.current.draft,body:"editC"}));
  await tick();
  expect(save).toHaveBeenCalledWith("course","",expect.objectContaining({body:"editC"}));
});

it("blocks external Markdown images in chat and documents",()=>{
  for(const documentMode of [false,true]){
    const view=render(<MarkdownMath content="![test](https://example.invalid/img)" documentMode={documentMode}/>);
    expect(view.container.querySelector("img")).toBeNull();
    expect(view.container.textContent).toContain("[图片 · test]");
    view.unmount();
  }
});

it("rejects late dialog requests after StrictMode unmount", async()=>{
  const view=renderHook(useStudyDialog,{wrapper:StrictMode});
  const ask=view.result.current;
  const show=HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal=vi.fn();
  try {
    const pending=ask("title","description","confirm");
    expect(document.querySelector("dialog")).not.toBeNull();
    view.unmount();
    expect(await pending).toBeNull();
    expect(await ask("late","description","confirm")).toBeNull();
    expect(document.querySelector("dialog")).toBeNull();
  } finally {HTMLDialogElement.prototype.showModal=show;}
});

it("keeps autosave enabled after refresh fails",async()=>{
  const view=renderHook(()=>useNotes("course","scope",materials,false,vi.fn(),async()=>{throw Error();}));
  const n=view.result;
  await act(async()=>n.current.select("A"));
  for (const body of ["first","next"]) {
    act(()=>n.current.change({...n.current.draft,body}));
    await tick();
    expect(n.current.blocked).toBe(false);
    expect(n.current.notice).toContain("刷新失败");
  }
  expect(save).toHaveBeenCalledTimes(2);
});
