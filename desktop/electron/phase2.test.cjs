const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const path=require("node:path");
const os=require("node:os");
const cp=require("node:child_process");
const adapter=require("./dist/codexClient");
const {clientActions}=require("./dist/clientActions");

test("scan follows selected junction only, skips denied subtree and revokes IDs",async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),"study-scan-"));
  const root=path.join(tmp,"real"), alias=path.join(tmp,"course"), denied=path.join(root,"denied");
  const outside=path.join(tmp,"outside");
  await fs.mkdir(root);
  await fs.mkdir(denied);
  await fs.mkdir(outside);
  await fs.writeFile(path.join(root,"note.md"),"content");
  await fs.writeFile(path.join(outside,"private.md"),"excluded");
  await fs.symlink(root,alias,"junction");
  await fs.symlink(outside,path.join(root,"link"),"junction");
  const original=fs.readdir;
  t.mock.method(fs,"readdir",async(dir,options)=>{
    if(dir===denied)throw Error("denied");
    return original(dir,options);
  });
  const key=require.resolve("electron");
  const old=require.cache[key];
  let handle;
  const sender={mainFrame:{}};
  require.cache[key]={exports:{ipcMain:{handle:(_,fn)=>{handle=fn;}},
    dialog:{showOpenDialog:async()=>({filePaths:[alias]})}}};
  t.after(async()=>{
    if(old)require.cache[key]=old;else delete require.cache[key];
    await fs.unlink(alias);
    await fs.unlink(path.join(root,"link"));
    await fs.rm(tmp,{recursive:true});
  });
  const reset=require("./dist/folderScan").installScan(()=>({webContents:sender}));
  const call=(op,id)=>handle({sender,senderFrame:sender.mainFrame},op,id);
  const scan=await call("choose");
  assert.equal(scan.skipped,2);
  assert.deepEqual(scan.files.map(f=>f.relativePath),["course/note.md"]);
  const {id}=scan.files[0];
  assert.equal(String(await call("read",id)),"content");
  await fs.writeFile(path.join(root,"note.md"),"changed");
  await assert.rejects(call("read",id),/重新扫描/);
  const next=await call("choose");
  reset();
  await assert.rejects(call("read",next.files[0].id),/重新扫描/);
  fs.readdir.mock.mockImplementation(async()=>Array(10001).fill({name:".hidden"}));
  await assert.rejects(call("choose"),/10000/);
});

test("login and inspection accept cancellation and release the client",async t=>{
  const actions=clientActions(()=>true,"","test");
  const wait=signal=>new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(Error("cancelled"))));
  let inspect=true;
  t.mock.method(adapter,"inspectCodex",async signal=>inspect?wait(signal):{bin:"mock",loggedIn:false});
  t.mock.method(adapter,"loginCodex",(_,signal)=>wait(signal));
  for (inspect of [true,false]){
    const pending=actions.invoke("client-login");
    await new Promise(r=>setImmediate(r));
    await actions.invoke("client-stop",{id:"settings"});
    await assert.rejects(pending,/已停止|cancelled/);
  }
  assert.equal((await actions.invoke("client-status")).loggedIn,false);
});

test("Windows cancellation targets only the child tree", {skip:process.platform!=="win32"},async t=>{
  let callback;
  t.mock.method(cp,"execFile",(bin,args,options,done)=>{
    if(bin.endsWith("taskkill.exe")){
      assert.deepEqual(args,["/PID","12345","/T","/F"]);
      queueMicrotask(()=>{done(null);callback(Error("terminated"));});
    } else {
      assert.equal(args[0],"login");
      callback=done;
    }
    return {pid:12345,exitCode:null,signalCode:null};
  });
  const controller=new AbortController();
  const pending=adapter.loginCodex("mock",controller.signal);
  controller.abort();
  await assert.rejects(pending,/已取消登录/);
  assert.equal(cp.execFile.mock.callCount(),2);
});

test("unsigned PATH candidate requires a signed AppX fallback", {skip:process.platform!=="win32"},async t=>{
  let checked=false;
  t.mock.method(cp,"execFile",(bin,args,options,done)=>{
    const script=args.at(-1);
    const mocks=[
      "function Get-Command { [pscustomobject]@{Source='C:/unsigned/codex.exe'} }",
      "function Get-AppxPackage { [pscustomobject]@{InstallLocation='C:/fixture'} }",
      "function Get-AuthenticodeSignature($LiteralPath){$status=if($LiteralPath -like '*fixture*' -and $trusted){'Valid'}else{'NotSigned'};[pscustomobject]@{Status=$status;SignerCertificate=[pscustomobject]@{Subject='O=\"OpenAI OpCo, LLC\"'}}}"
    ].join(";");
    for(const trusted of ["$true","$false"]){
      const result=cp.spawnSync(bin,["-NoProfile","-NonInteractive","-Command",
        "$trusted="+trusted+";"+mocks+";"+script],{windowsHide:true,encoding:"utf8"});
      if(trusted==="$true"){
        assert.equal(result.status,0,result.stderr);
        assert.match(result.stdout,/fixture.*codex.exe/);
      }else assert.equal(result.status,2);
    }
    checked=true;
    queueMicrotask(()=>done(Error("fixture complete")));
    return {};
  });
  await assert.rejects(adapter.inspectCodex(),/fixture complete/);
  assert.equal(checked,true);
});

test("spawn error without close releases timer, abort listener and nonempty turn directory",async t=>{
  const {EventEmitter,getEventListeners}=require("node:events");
  const {PassThrough}=require("node:stream");
  const controller=new AbortController();
  let cwd, timer;
  const set=global.setTimeout;
  t.mock.method(global,"setTimeout",(fn,ms,...args)=>{
    const handle=set(fn,ms,...args);
    if(ms===90000) timer=handle;
    return handle;
  });
  const clear=t.mock.method(global,"clearTimeout");
  t.mock.method(cp,"spawn",(_bin,_args,options)=>{
    cwd=options.cwd;
    require("node:fs").writeFileSync(path.join(cwd,"temporary"),"fixture");
    const child=Object.assign(new EventEmitter(),{
      stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()
    });
    queueMicrotask(()=>child.emit("error",Error("ENOENT")));
    return child;
  });
  await assert.rejects(adapter.promptCodex("fixture","",controller.signal),/无法启动/);
  assert.ok(timer && clear.mock.calls.some(call=>call.arguments[0]===timer));
  assert.equal(getEventListeners(controller.signal,"abort").length,0);
  await assert.rejects(fs.stat(cwd),{code:"ENOENT"});
});
