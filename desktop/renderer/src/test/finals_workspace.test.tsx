import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import FinalsWorkspace from "@/components/FinalsWorkspace";
import {api} from "@/lib/api";
import {today,type Catalog} from "@/lib/finals";
import type {Schedule} from "@/lib/exams";

const catalog:Catalog={label:"本地测试",subjects:["示例课"],skipped:0,files:[
 {course:"示例课",rel:"示例课/01 录音/考试范围.md",kind:"scope",size:4,mtime:1},
 {course:"示例课",rel:"示例课/01 录音/课堂.wav",kind:"audio",size:40,mtime:1},
 {course:"示例课",rel:"期末突击复习/01_示例课/手册.html",kind:"sprint",size:12,mtime:1}
]};
const exam=(title:string,start:string,id:string):Schedule=>({exam_id:id,title,subject_id:null,exam_at:start,end_at:start.slice(0,11)+(start.endsWith("09:00")?"10:00":"16:00"),location:"",note:""});
const exams=[exam("没有资料的课程","2030-01-03T15:00","b"),exam("示例课A","2030-01-03T09:00","a")];
const now=new Date(2029,11,31,18).getTime();
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();localStorage.clear();});
it("keeps both same-day exams and unmatched courses, excludes exams after their known end",()=>{
 expect(today(exams,now,[],catalog.subjects).map(x=>[x.exam.exam_id,x.course])).toEqual([["a","示例课"],["b",undefined]]);
 expect(today(exams,new Date(2030,0,3,11).getTime(),[],catalog.subjects).map(x=>x.exam.exam_id)).toEqual(["b"]);
});
it("requires explicit catalog and source confirmation, opens generated guide, and only indexes PDF/MD locally",async()=>{
 const bridge=vi.fn(async(op:string)=>op==="load"?null:op==="preview"?{data:catalog,token:"t",changes:{added:3,changed:0,unchanged:0,removed:0}}:op==="read"?new Uint8Array([35,32,65]):catalog);
 vi.stubGlobal("desktopBridge",{finals:bridge});
 vi.spyOn(api,"createSubject").mockResolvedValue({subject_id:"sid",name:"示例课",book_title:null,isbn:null});
 const upload=vi.spyOn(api,"uploadMaterial").mockResolvedValue({task_id:"t",status:"done",stage:"completed",progress_pct:100});
 render(<FinalsWorkspace reader="test" exams={exams} now={now} subjects={[]} onLibraryChange={async()=>{}}/>);
 fireEvent.click(screen.getByText("选择期末文件夹"));await screen.findByText("确认导入目录索引");expect(bridge.mock.calls.some(c=>c[0]==="apply")).toBe(false);
 fireEvent.click(screen.getByText("确认导入目录索引"));await screen.findByText("打开首选复习资料");
 expect(screen.getByText("没有匹配的课程资料")).toBeTruthy();
 fireEvent.click(screen.getByText("打开首选复习资料"));await waitFor(()=>expect(bridge).toHaveBeenCalledWith("open","test","期末突击复习/01_示例课/手册.html"));
 const select=screen.getByLabelText("核对本次范围来源") as HTMLSelectElement;fireEvent.change(select,{target:{value:select.options[1].value}});
 expect(screen.getByText("范围来源已核对")).toBeTruthy();
 fireEvent.click(screen.getByText("加入可检索资料库"));expect(upload).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText("确认本地入库"));await waitFor(()=>expect(upload).toHaveBeenCalledTimes(1));
 expect(upload.mock.calls[0].slice(3)).toEqual(["syllabus","本地测试/示例课/01 录音/考试范围.md",false,undefined,true]);
});

it("keeps all seven exams including a full-name alias, two exams in a day and a missing deck",()=>{
 const courseNames=["习概","基础课","示例课","实践甲","微机原理与接口技术","译法课"];
 const timetable=[["习近平新时代中国特色社会主义思想概论（2023版）","2030-02-03T15:00"],["基础课","2030-02-04T09:00"],["示例课A","2030-02-06T09:00"],["无资料课","2030-02-07T09:00"],["实践甲","2030-02-07T15:00"],["微型计算机原理","2030-02-08T09:00"],["译法课","2030-02-09T09:00"]];
 const plan=today(timetable.map(([name,at],i)=>exam(name,at,String(i))).reverse(),now,[],courseNames);
 expect(plan).toHaveLength(7);expect(plan.map(x=>x.course)).toEqual(["习概","基础课","示例课",undefined,"实践甲","微机原理与接口技术","译法课"]);
});
it("does not classify an unchecked scope candidate as authoritative",async()=>{
 const bridge=vi.fn(async(op:string)=>op==="read"?new Uint8Array([35,32,65]):catalog);
 vi.stubGlobal("desktopBridge",{finals:bridge});vi.spyOn(api,"createSubject").mockResolvedValue({subject_id:"sid",name:"示例课",book_title:null,isbn:null});
 const upload=vi.spyOn(api,"uploadMaterial").mockResolvedValue({task_id:"t",status:"done",stage:"duplicate",progress_pct:100});
 render(<FinalsWorkspace reader="test-b" exams={exams} now={now} subjects={[]} onLibraryChange={async()=>{}}/>);
 fireEvent.click(await screen.findByText("加入可检索资料库"));fireEvent.click(screen.getByText("确认本地入库"));await waitFor(()=>expect(upload).toHaveBeenCalledTimes(1));
 expect(upload.mock.calls[0][3]).toEqual("notes");expect(upload.mock.calls[0][7]).toBe(true);
});