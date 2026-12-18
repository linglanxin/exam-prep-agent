import {it,expect,vi,afterEach} from "vitest";
import {render,waitFor,cleanup} from "@testing-library/react";
import {ContinuousPdf,zoomFraction} from "@/components/ContinuousPdf";
import {PageOverlay} from "@/components/PdfTools";
import {exportVault} from "@/lib/exportVault";
import {unzipSync,strFromU8} from "fflate";
import type {ComponentProps} from "react";
import type {MaterialItem} from "@/lib/types";

const mocks=vi.hoisted(()=>({
  list:{getVirtualItemForOffset:()=>({index:0}),measure:vi.fn(),scrollToIndex:vi.fn(),getVirtualItems:()=>[],getTotalSize:()=>2000},
  text:vi.fn(),fetch:vi.fn()
}));
vi.mock("@tanstack/react-virtual",()=>({useVirtualizer:()=>mocks.list}));
vi.mock("@/lib/api",()=>({fetchLocalBinary:mocks.fetch}));
vi.mock("pdfjs-dist",()=>({TextLayer:class {
  constructor({container}:{container:HTMLElement}){mocks.text();container.innerHTML="<span>term</span>";}
  async render(){}
  cancel(){}
}}));
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});

it("keeps a finite zoom anchor while the page has zero height",()=>{
  expect(zoomFraction(50,{top:50,height:0})).toBe(0);
  expect(zoomFraction(100,{top:50,height:100})).toBe(0.5);
});

it.each(["text","element"])("selection and zoom preserve scroll, citation aligns (%s)",kind=>{
  const viewport=document.createElement("div");
  document.body.append(viewport);
  viewport.innerHTML='<div data-reader-page="2">selection</div>';
  const props={scroll:{current:viewport},doc:{numPages:3},width:600,page:1,tools:{rotation:0},
    zoom:1,highlight:false,go:vi.fn(),jumpKey:0,canEdit:true} as unknown as ComponentProps<typeof ContinuousPdf>;
  const view=render(<ContinuousPdf {...props}/>);
  mocks.list.scrollToIndex.mockClear();
  const range=document.createRange();
  range.selectNodeContents(kind==="element"?viewport.firstChild!:viewport.firstChild!.firstChild!);
  window.getSelection()!.addRange(range);
  view.rerender(<ContinuousPdf {...props} page={2}/>);
  view.rerender(<ContinuousPdf {...props} page={2} zoom={1.5}/>);
  vi.spyOn(viewport.firstElementChild!,"getBoundingClientRect").mockReturnValue(new DOMRect(0,30,100,200));
  vi.spyOn(viewport,"getBoundingClientRect").mockReturnValue(new DOMRect(0,0,100,100));
  const go=vi.mocked(props.go);
  viewport.dispatchEvent(new Event("scrollend"));
  viewport.dispatchEvent(new WheelEvent("wheel",{ctrlKey:true,deltaY:-1}));
  window.getSelection()!.removeAllRanges();
  viewport.dispatchEvent(new Event("scrollend"));
  expect(go).not.toHaveBeenCalled();
  viewport.dispatchEvent(new WheelEvent("wheel",{deltaY:1}));
  viewport.dispatchEvent(new Event("scrollend"));
  expect(go).toHaveBeenCalledWith(1);
  expect(mocks.list.scrollToIndex).not.toHaveBeenCalled();
  view.rerender(<ContinuousPdf {...props} page={2} zoom={1.5} jumpKey={1}/>);
  expect(mocks.list.scrollToIndex).toHaveBeenCalledWith(1,{align:"start"});
  viewport.remove();
});

it("search changes marks without rebuilding PDF text",async()=>{
  const tools={rendered:{viewport:{scale:1},page:{pageNumber:1,streamTextContent:vi.fn()}},
    marks:[],mode:"选字",needle:""} as unknown as ComponentProps<typeof PageOverlay>["tools"];
  const scroll=HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView=vi.fn();
  try{
    const view=render(<PageOverlay tools={tools} canEdit/>);
    await waitFor(()=>expect(view.container.textContent).toContain("term"));
    view.rerender(<PageOverlay tools={{...tools,needle:"term"}} canEdit/>);
    await waitFor(()=>expect(view.container.querySelector(".reader-match")).not.toBeNull());
    view.rerender(<PageOverlay tools={tools} canEdit/>);
    expect(view.container.querySelector(".reader-match")).toBeNull();
    expect(mocks.text).toHaveBeenCalledTimes(1);
  }finally{HTMLElement.prototype.scrollIntoView=scroll;}
});

it("vault keeps dotted titles and lists missing previews",async()=>{
  mocks.fetch.mockResolvedValue(new TextEncoder().encode("[[坏.pdf]]"));
  let blob!:Blob;
  vi.stubGlobal("URL",class extends URL {static createObjectURL(b:Blob){blob=b;return "blob:test";}});
  vi.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(()=>{});
  const count=await exportVault([{material_id:"a",filename:"原件.md",display_name:"2.1 同步",status:"ready"},
    {material_id:"b",filename:"坏.pdf",status:"failed"}] as MaterialItem[],[]);
  expect(count).toBe(1);
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
  const buffer=await new Promise<ArrayBuffer>(resolve=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(blob);
  });
  const files=unzipSync(new Uint8Array(buffer));
  expect(Object.keys(files)).toContain("1-2.1 同步.md");
  expect(strFromU8(files["未转换链接.txt"])).toContain("坏.pdf");
});
