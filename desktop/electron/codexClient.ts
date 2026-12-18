import {execFile, spawn,type ChildProcess} from "node:child_process";

import {mkdir, mkdtemp, rm} from "node:fs/promises";
import os from "node:os";
import path from "node:path";


const sys=path.join(process.env.SystemRoot || "C:\\Windows","System32");
const disabled=["view_image","defer_async_user_messaging","shell_tool","unified_exec","shell_snapshot","hooks","plugins","remote_plugin",
  "apps","browser_use","browser_use_external","computer_use","image_generation","memories",
  "skill_mcp_dependency_install","multi_agent","multi_agent_v2","tool_suggest","code_mode_host"];
const config=['model_provider="openai"','forced_login_method="chatgpt"','approval_policy="never"',
  'web_search="disabled"','project_doc_max_bytes=0','skills.bundled.enabled=false','mcp_servers={}',
  'default_permissions="study"','permissions.study.filesystem={":workspace_roots"="read"}',
  'permissions.study.network.enabled=false','shell_environment_policy.inherit="none"'];

const profile=path.join(process.env.LOCALAPPDATA || os.homedir(),"ExamPrepAgent","CodexClient-v1");
function environment() {
  const env:NodeJS.ProcessEnv={};
  for(const key of ["SystemRoot","WINDIR","USERPROFILE","HOME","LOCALAPPDATA","APPDATA","CODEX_HOME",
    "TEMP","TMP","PROGRAMFILES","PROCESSOR_ARCHITECTURE","HOMEDRIVE","HOMEPATH","COMSPEC"])
    if(process.env[key]) env[key]=process.env[key];
  env.CODEX_HOME=profile;
  env.HOME=profile;
  env.USERPROFILE=profile;
  env.PATH=sys;
  return env;
}

function stopTree(child:ChildProcess) {
  if(!child.pid || child.exitCode!==null || child.signalCode!==null) return;
  if(process.platform!=="win32") {child.kill();return;}
  execFile(path.join(sys,"taskkill.exe"),["/PID",String(child.pid),"/T","/F"],
    {windowsHide:true,timeout:5000},error=>{if(error && child.exitCode===null) child.kill();});
}

function run(bin:string,args:string[],options:{
  cwd:string;env:NodeJS.ProcessEnv;windowsHide:boolean;timeout:number;maxBuffer:number;signal?:AbortSignal;
}){
  const {signal,timeout,...config}=options;
  return new Promise<{stdout:string;stderr:string}>((resolve,reject)=>{
    if(signal?.aborted) {reject(Error("已停止"));return;}
    let stopped=false;
    const stop=()=>{if(!stopped){stopped=true;stopTree(child);}};
    const child=execFile(bin,args,{...config,encoding:"utf8"},(error,stdout,stderr)=>{
      clearTimeout(timer);
      signal?.removeEventListener("abort",stop);
      if(stopped || signal?.aborted) reject(Error("已停止"));
      else if(error) reject(error);
      else resolve({stdout,stderr});
    });
    const timer=setTimeout(stop,timeout);
    signal?.addEventListener("abort",stop,{once:true});
  });
}

export async function inspectCodex(signal?:AbortSignal) {
  const script=[
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8",
    "function Test-OfficialCodex($exe){if(!$exe){return $false}; $sig=Get-AuthenticodeSignature -LiteralPath $exe -ErrorAction SilentlyContinue; return ($sig.Status -eq 'Valid' -and $sig.SignerCertificate.Subject -match 'O=\"OpenAI OpCo, LLC\"')}",
    "$cmd=Get-Command codex.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1",
    "$exe=$cmd.Source",
    "if(!(Test-OfficialCodex $exe)){$pkg=Get-AppxPackage -Name OpenAI.Codex -ErrorAction SilentlyContinue | Select-Object -First 1; if(!$pkg){exit 1}; $exe=Join-Path $pkg.InstallLocation 'app/resources/codex.exe'; if(!(Test-OfficialCodex $exe)){exit 2}}",
    "$exe"
  ].join(";");
  const options={signal,windowsHide:true,timeout:15000,maxBuffer:128000,cwd:os.tmpdir()};
  const bin=(await run(path.join(sys,"WindowsPowerShell/v1.0/powershell.exe"),
    ["-NoProfile","-NonInteractive","-Command",script],{...options,
      env:{...environment(),PATH:process.env.PATH,PSModulePath:path.join(sys,"WindowsPowerShell/v1.0/Modules")}})).stdout.trim();
  if(!path.isAbsolute(bin)||path.basename(bin).toLowerCase()!=="codex.exe") throw Error("未找到官方 Codex");
  await mkdir(profile,{recursive:true});
  const cli={...options,env:environment()};
  const version=(await run(bin,["--version"],cli)).stdout.trim();
  if(!/^codex-cli [\d.a-z-]+$/.test(version)) throw Error("版本不可用");
  const help=(await run(bin,["exec","--help"],cli)).stdout;
  if(!["--ignore-user-config","--ignore-rules","--ephemeral","--json"].every(k=>help.includes(k)))
    throw Error("版本不支持隔离");
  const login=await run(bin,["login","status"],cli).catch(()=>null);
  signal?.throwIfAborted();
  const loggedIn=!!login && /Logged in using ChatGPT/i.test(login.stdout+login.stderr);
  return {bin,version,loggedIn,validatedBuild:version==="codex-cli 0.178.0-alpha.5"};
}

export async function loginCodex(bin:string,signal:AbortSignal) {
  await run(bin,["login"],{env:environment(),cwd:profile,windowsHide:true,timeout:180000,
    maxBuffer:65536,signal}).catch(()=>{throw Error(signal.aborted?"已取消登录":"登录未完成，请在官方页面重试");});
}

export async function logoutCodex(bin:string,signal:AbortSignal) {
  await run(bin,["logout"],{env:environment(),cwd:profile,windowsHide:true,timeout:15000,
    maxBuffer:65536,signal}).catch(()=>{throw Error("退出未完成，请重新检测登录状态");});
}

export async function promptCodex(bin:string, text:string, signal:AbortSignal) {
  const cwd=await mkdtemp(path.join(os.tmpdir(),"study-turn-"));
  try {
    const args=["exec","--ignore-user-config","--ignore-rules","--ephemeral","--skip-git-repo-check",
      "--json",...disabled.flatMap(key=>["--disable",key]),...config.flatMap(v=>["-c",v]),"-"];
    return await new Promise<string>((resolve,reject)=>{
      if(signal.aborted) {reject(Error("已停止"));return;}
      const child=spawn(bin,args,{cwd,env:environment(),shell:false,windowsHide:true});
      let buffer="",error="",answer="",done=false,invalid=false;
      let stopped=false;
      const stop=()=>{if(!stopped){stopped=true;stopTree(child);}};
      const timer=setTimeout(stop,90000);
      const cleanup=()=>{
        clearTimeout(timer);
        signal.removeEventListener("abort",stop);
      };
      signal.addEventListener("abort",stop,{once:true});
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stderr.on("data",line=>{error=(error+line).slice(-3000);});
      child.stdout.on("data",part=>{
        buffer+=part;
        if(buffer.length>256000) {invalid=true;stop();return;}
        const lines=buffer.split("\n");
        buffer=lines.pop()!;
        for(const line of lines) {
          if(!line.trim()) continue;
          try {
            const e=JSON.parse(line);
            if(e.type==="turn.completed") done=true;
            if(e.type==="error" || e.type==="turn.failed") error+=e.message||e.error?.message||"";
            if(e.item?.type==="error") {
              if(e.item.severity!=="warning") error+=String(e.item.message||"");
              continue;
            }
            if(e.item && !["agent_message","reasoning","todo_list"].includes(e.item.type)) {invalid=true;stop();return;}
            if(e.type==="item.completed" && e.item?.type==="agent_message") answer=e.item.text;
          } catch {invalid=true;stop();return;}
        }
      });
      child.once("error",()=>{
        cleanup();
        reject(Error("无法启动 Codex"));
      });
      child.once("close",code=>{
        cleanup();
        if(!stopped && !invalid && !signal.aborted && code===0 && done && answer?.trim()) resolve(answer.trim());
        else reject(Error(signal.aborted?"已停止":invalid?"工具隔离校验失败":/quota|usage limit|rate limit|429/i.test(error)?
          "Codex 额度不足或限流":/401|login|authentication/i.test(error)?"请在官方 Codex CLI 重新登录":
          "Codex 未完成回答，请检查客户端版本、权限或网络"));
      });
      child.stdin.on("error",()=>{});
      child.stdin.end(text,"utf8");
    });
  } finally {
    const temp=path.resolve(os.tmpdir());
    if(path.dirname(path.resolve(cwd))===temp && path.basename(cwd).startsWith("study-turn-")){
      await rm(cwd,{recursive:true,force:true,maxRetries:3});
    }
  }
}
