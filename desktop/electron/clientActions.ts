import {inspectCodex, loginCodex, logoutCodex, promptCodex} from "./codexClient";

type Request={id:string; subject:string; context:Record<string,unknown>};
type Evidence={prompt:string|null;answer_md:string;sources:{ref_id:string}[]};

export function clientActions(connected:()=>boolean,url:string,token:string) {
  let verified="", running:{id:string;controller:AbortController}|undefined;
  function reset() {
    verified="";
    running?.controller.abort();
  }
  async function invoke(op:string, request?:Request) {
    if(op==="client-ready") return !!verified;
    if(op==="client-stop") {
      if(running && request?.id===running.id) running.controller.abort();
      return;
    }
    if(running) throw Error("客户端正在处理上一轮请求");
    const controller=new AbortController();
    running={controller,id:request?.id||"settings"};
    const signal=controller.signal;
    function check() {
      if(signal.aborted || !connected()) throw Error("连接已停止");
    }
    try {
      const info=await inspectCodex(signal).catch(()=>{check();throw Error("未检测到可验证的官方 Codex CLI，或版本不支持隔离");});
      check();
      if(!info.loggedIn || verified!==info.version) verified="";
      if(op==="client-logout") {
        verified="";
        if(info.loggedIn) await logoutCodex(info.bin,signal);
        check();
        if((await inspectCodex(signal)).loggedIn) throw Error("仍处于登录状态，请重新检测");
        return {version:info.version,loggedIn:false,verified:false};
      }
      if(op==="client-login" && !info.loggedIn) {
        await loginCodex(info.bin,signal);
        check();
        const after=await inspectCodex(signal);
        check();
        if(after.bin!==info.bin || after.version!==info.version) throw Error("客户端已更新，请重新检测");
        info.loggedIn=after.loggedIn;
      }
      // This signed release completed an isolated, real ChatGPT smoke test.
      // Detection never submits a model request. Other versions need explicit verification.
      if(info.loggedIn && info.validatedBuild && ["client-login","client-status"].includes(op)) verified=info.version;
      if(op==="client-test") {
        if(!info.loggedIn) throw Error("请先使用官方登录");
        verified="";
        const answer=await promptCodex(info.bin,"请回复 OK",signal);
        check();
        if(answer.trim()!=="OK") throw Error("没有收到预期回复，未启用");
        verified=info.version;
      }
      if(op!=="client-ask") return {version:info.version,loggedIn:info.loggedIn,verified:!!verified};
      if(!verified || !info.loggedIn || !request?.id || !/^[A-Za-z0-9_-]+$/.test(request.subject))
        throw Error("请在设置中验证 Codex");
      const response=await fetch(url+"/local/subjects/"+request.subject+"/client-context",{
        method:"POST",headers:{"X-Local-Token":token,"Content-Type":"application/json"},
        body:JSON.stringify(request.context),signal,redirect:"error"
      });
      if(!response.ok) throw Error("请核对资料版本和提问范围");
      const {prompt,...result}=await response.json() as Evidence;
      check();
      if(prompt) {
        const answer=await promptCodex(info.bin,prompt,signal);
        check();
        const valid=new Set(result.sources.map(s=>s.ref_id));
        result.answer_md=answer.replace(/\[(S\d+)\]/g,(mark,id)=>valid.has(id)?mark:"");
      }
      return result;
    } finally {
      running=undefined;
    }
  }
  return {reset,invoke};
}
