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
