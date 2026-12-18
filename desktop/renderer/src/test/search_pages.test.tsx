import {fireEvent,render,screen} from "@testing-library/react";
import {expect,it,vi} from "vitest";
import {LibrarySearch} from "@/components/LibrarySearch";
import {api} from "@/lib/api";
import type {SubjectItem} from "@/lib/types";

it("keeps separate pages of one file accessible after loading more", async()=>{
  const open=vi.fn();
  const search=vi.spyOn(api,"searchLibrary").mockImplementation(async(_q,_s,offset=0)=>({
    total:2,hits:[{material_id:"m",subject_id:"s",filename:"教材.pdf",snippet:"正文",preview_page_no:offset+1}]
  }));
  try {
    render(<LibrarySearch subjects={[{subject_id:"s",name:"课程"} as SubjectItem]} onOpen={open}/>);
    fireEvent.change(screen.getByRole("searchbox"),{target:{value:"正文"}});
    fireEvent.click(await screen.findByText("加载更多"));
    fireEvent.click(await screen.findByText(/第 2 页/));
    expect(screen.getByText(/第 1 页/)).toBeVisible();
    expect(open.mock.calls[0][1].preview_page_no).toBe(2);
    expect(screen.queryByText("加载更多")).toBeNull();
  } finally {search.mockRestore();}
});

import {Shelf} from "@/components/Shelf";
it("opens a personal shelf at the last page across courses",async()=>{
  const open=vi.fn();
  const spy=vi.spyOn(api,"overview").mockResolvedValue({items:[{
    material_id:"id",subject_id:"s",category:"slides",filename:"课堂.pdf",chapter_id:null,marks:0,
    updated:1,favorite:0,trashed:0,preview_page_no:34,page_count:80,shelves:["期末"],tags:[]
  }]});
  try{
    render(<Shelf reader="a" browsing={()=>{}} subjects={[{subject_id:"s",name:"课程"} as SubjectItem]}
      open={open} refresh={async()=>{}}/>);
    await screen.findByText("合集 · 期末");
    fireEvent.change(screen.getByLabelText("按合集或标签筛选"),{target:{value:"合集 · 期末"}});
    fireEvent.click(screen.getByText("课堂.pdf"));
    expect(open.mock.calls[0][1].preview_page_no).toBe(34);
  } finally {spy.mockRestore();}
});
