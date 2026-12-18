import {clientInventory} from "./clientInventory";
import {clientActions} from "./clientActions";
import {app, clipboard, BrowserWindow, ipcMain, powerMonitor} from "electron";
import {randomBytes} from "node:crypto";
import {createServer, Server, Socket} from "node:net";
import path from "node:path";
import fs from "node:fs";

const clients=["OpenCode","Open Design","Antigravity","Codex","Claude Code","Kimi Code","WorkBuddy"];
const tools=["list_subjects","list_materials","search_materials","read_page","read_section","get_current_page","list_backlinks"];
type Position={material_id:string;revision_id:string;page:number};
type Grant={
  id:string; client:string; subject:string; titles:string[]; versions:Record<string,string>; current:boolean;
  server:Server; socket?:Socket; pair:string; expires:number; paused:boolean; count:number;
};

export function installConnections(window:()=>BrowserWindow|null, account:()=>string|undefined, url:string, token:string) {
  const grants=new Map<string,Grant>();
  const events:{time:number;client:string;tool:string;status:string}[]=[];
  const command=app.isPackaged?path.join(process.resourcesPath,"study_mcp.exe"):
    path.resolve(__dirname,"../../local_agent/dist/study_mcp.exe");
  let owner="", locked=false, suspended=false, position:Position|undefined;
  function record(g:Grant,tool:string,status:string) {
    events.unshift({time:Date.now(),client:g.client,tool,status});
    events.length=Math.min(100,events.length);
  }
  function close(g:Grant) {
    grants.delete(g.id);
    g.socket?.destroy();
    g.server.close();
  }
  const clientsApi=clientActions(connected,url,token);
  function revoke() {
    clientsApi.reset();
    grants.forEach(close);
    position=undefined;events.length=0;
  }
  function reset() {
    owner="";
    revoke();
  }
  function connected() {
    return !locked && !suspended && !!owner && owner===account() && !!window() && !window()?.isDestroyed();
  }
  function authorized(g:Grant,socket:Socket) {
    return grants.get(g.id)===g && connected() && g.socket===socket && !socket.destroyed &&
      g.expires>Date.now() && !g.paused;
  }
  function accept(g:Grant,socket:Socket) {
    socket.on("error",()=>socket.destroy());
    if(!connected() || grants.get(g.id)!==g || g.socket || g.paused) {socket.destroy();return;}
    g.socket=socket;g.expires=0;g.pair=randomBytes(8).toString("hex");g.count=0;
    record(g,"配对","等待确认");
    socket.once("close",()=>{
      if(g.socket===socket) {g.socket=undefined;g.expires=0;record(g,"连接","断开");}
    });
    let buffer="",busy=false;
    socket.setEncoding("utf8");
    socket.on("data",async chunk=>{
      buffer+=chunk;
      if(busy || buffer.length>32768) {socket.destroy();return;}
      if(!buffer.includes("\n")) return;
      busy=true;
      let tool="拒绝",data:unknown,ok=false;
      const startPosition=position;
      try {
        const input=JSON.parse(buffer);
        if(!tools.includes(input.tool)) throw Error();
        tool=input.tool;
        if(!authorized(g,socket) || ++g.count>100 || (tool==="get_current_page" && (!g.current||!position))) throw Error();
        const response=await fetch(url+"/local/external/read",{
          method:"POST",headers:{"X-Local-Token":token,"Content-Type":"application/json"},
          signal:AbortSignal.timeout(5000),redirect:"error",
          body:JSON.stringify({subject_id:g.subject,versions:g.versions,tool,arguments:input.arguments,
            position:tool==="get_current_page"?startPosition:undefined})
        });
        if(!response.ok) throw Error();
        data=await response.json();
        ok=authorized(g,socket) && (tool!=="get_current_page" || position===startPosition) &&
          JSON.stringify(data).length<=16000;
      } catch { ok=false; }
      if(grants.has(g.id)) record(g,tool,ok?"允许":"拒绝");
      if(!socket.destroyed) socket.write(JSON.stringify(ok?{ok,data}:{ok:false})+"\n");
      busy=false;buffer="";
    });
  }
  ipcMain.handle("study:bridge",async (event,op,value)=>{
    if(event.sender!==window()?.webContents || event.senderFrame!==event.sender.mainFrame) throw Error("不可用");
    if(op==="owner") {
      if(value!==owner) reset();
      if(value && value===account()) owner=value;
      return;
    }
    if(op==="position") {position=value||undefined;return;}
    if(!connected()) {revoke();throw Error("请重新登录后开启外部连接");}
    if(op==="client-inventory") return clientInventory();
    if(["client-status","client-ready","client-stop","client-logout","client-test","client-login","client-ask"].includes(op)) return clientsApi.invoke(op,value);
    if(op==="status") return {ready:fs.existsSync(command),events,grants:[...grants.values()].map(g=>({
      id:g.id,client:g.client,subject:g.subject,titles:g.titles,versions:g.versions,current:g.current,
      pair:g.pair,expires:g.expires,paused:g.paused,waiting:!!g.socket && !g.expires
    }))};
    if(op==="create") {
      if(!clients.includes(value.client) || !value.subject || !Object.keys(value.versions).length ||
        Object.keys(value.versions).length>30 || grants.size>=8 || !fs.existsSync(command)) throw Error("无法建立连接");
      const ownerAtStart=owner;
      const response=await fetch(url+"/local/subjects/"+encodeURIComponent(value.subject)+"/materials",{
        headers:{"X-Local-Token":token},redirect:"error",signal:AbortSignal.timeout(5000)});
      if(!response.ok || !connected() || owner!==ownerAtStart) throw Error("无法确认范围");
      const {materials}=await response.json() as {materials:{material_id:string;filename:string;
        display_name?:string;category:string;revision_id:string;folder?:string}[]};
      const titles=materials.filter(m=>m.category!=="exam_paper" && value.versions[m.material_id]===m.revision_id)
        .map(m=>[m.folder,m.display_name||m.filename].filter(Boolean).join("/"));
      if(!connected() || owner!==ownerAtStart || titles.length!==Object.keys(value.versions).length) throw Error("资料版本已变化");
      const id=randomBytes(16).toString("hex");
      const g:Grant={id,titles,client:value.client,subject:value.subject,versions:value.versions,current:!!value.current,
        server:createServer(socket=>accept(g,socket)),expires:0,paused:false,pair:"",count:0};
      grants.set(id,g);
      g.server.on("error",()=>close(g));
      g.server.listen("\\\\.\\pipe\\exam-study-"+id);
      record(g,"创建","尚未授权");return;
    }
    const g=grants.get(value.id);
    if(!g) throw Error("连接已关闭");
    if(op==="copy") {
      const name="study_"+g.id.slice(0,8);
      const config=g.client==="Codex"
        ? "[mcp_servers."+name+"]\ncommand = "+JSON.stringify(command)+"\nargs = [\""+g.id+"\"]"
        : JSON.stringify(g.client==="OpenCode"
          ? {mcp:{[name]:{type:"local",command:[command,g.id],enabled:true}}}
          : {mcpServers:{[name]:{command,args:[g.id]}}},null,2);
      clipboard.writeText(config);
      return;
    }
    if(op==="approve" && g.socket && value.pair===g.pair && !g.expires && !g.paused) {
      g.expires=Date.now()+15*60000;
      record(g,"配对","允许");
    } else if(op==="pause") {
      g.paused=!g.paused;
      g.socket?.destroy();g.expires=0;
      record(g,"连接",g.paused?"暂停":"等待重新配对");
    } else if(op==="revoke") {record(g,"连接","撤销");close(g);}
    else throw Error("请刷新配对状态");
  });
  const timer=setInterval(()=>{
    for(const g of grants.values()) if(g.expires && (g.expires<=Date.now() || !connected())) g.socket?.destroy();
  },5000);
  timer.unref();
  // Only the renderer can assert an online owner. Power events never grant access.
  powerMonitor.on("lock-screen",()=>{locked=true;revoke();});
  powerMonitor.on("unlock-screen",()=>{locked=false;});
  powerMonitor.on("suspend",()=>{suspended=true;revoke();});
  powerMonitor.on("resume",()=>{suspended=false;});
  app.on("before-quit",reset);
  return reset;
}
