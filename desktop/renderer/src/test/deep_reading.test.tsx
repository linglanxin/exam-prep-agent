import { expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { rotateRect } from "@/components/PdfTools";
import { api } from "@/lib/api";
import { hydrateReading, lastPage, readerKey, readPreference, persistReading } from "@/lib/reading";
import { ReadingTabs } from "@/components/ReadingTabs";
import type { MaterialItem } from "@/lib/types";

const doc: MaterialItem = {material_id:"m", subject_id:"s", revision_id:"r", chapter_id:null,
  filename:"test.pdf", category:"slides", preview_rel_path:"preview.pdf", status:"ready", page_count:40, created_at:"time"};
afterEach(()=>{cleanup(); localStorage.clear(); vi.restoreAllMocks();});

it("rotates normalized highlights without pixel drift",()=>{
  const rect = [0.125,0.25,0.5,0.125] as [number,number,number,number];
  expect(rotateRect(rect,90)).toEqual([0.625,0.125,0.125,0.5]);
  for(const angle of [0,90,180,270]) expect(rotateRect(rotateRect(rect,angle),-angle)).toEqual(rect);
});

it("serializes updates and hydrates only matching revisions",async()=>{
  const saved = vi.spyOn(api,"saveReading").mockResolvedValue({});
  const states = vi.spyOn(api,"readerStates").mockResolvedValue({states:[
    {material_id:"m",revision_id:"r",page:36,zoom:1.2,bookmarks:[2,36]}]});
  persistReading("user",doc,{page:2},vi.fn());
  persistReading("user",doc,{page:36},vi.fn());
  await hydrateReading("scope","user","s",[doc]);
  expect(saved.mock.calls.map(c=>c[1])).toEqual([2,36].map(page=>({page,reader:"user",revision_id:"r"})));
  expect(states).toHaveBeenCalledWith("s","user");
  expect(lastPage("scope",doc)).toBe(36);
  expect(lastPage("scope",{...doc,revision_id:"v2"})).toBe(1);
  expect(readPreference(readerKey("scope",doc)+":bookmarks",[])).toEqual([2,36]);
});

it("keeps bookmarks read-only offline and reopens a closed tab",()=>{
  const open = vi.fn();
  const second = {...doc,material_id:"two",filename:"second.pdf"};
  localStorage.setItem("scope:tabs",JSON.stringify(["m","two"]));
  render(<ReadingTabs scope="scope" active={doc} materials={[doc,second]} page={1}
    open={open} offline focus={false} toggleFocus={vi.fn()} onMarks={vi.fn()}/>);
  expect(screen.getByLabelText("本页书签")).toBeDisabled();
  fireEvent.click(screen.getByLabelText("关闭 second.pdf"));
  fireEvent.click(screen.getByText("重开"));
  expect(open).toHaveBeenCalledWith(second);
});
