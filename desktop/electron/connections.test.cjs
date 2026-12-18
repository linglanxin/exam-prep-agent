const {test} = require("node:test");
const assert = require("node:assert/strict");
const {EventEmitter} = require("node:events");

test("power events cannot restore an offline or reset owner", async t => {
  const powerMonitor = new EventEmitter();
  const sender = {mainFrame:{}};
  const win = {webContents:sender, isDestroyed:()=>false};
  let bridge;
  const electron = require.resolve("electron");
  const old = require.cache[electron];
  require.cache[electron] = {exports:{
    powerMonitor, app:new EventEmitter(), ipcMain:{handle:(_,fn)=>{bridge=fn;}}
  }};
  t.after(()=>{if(old) require.cache[electron]=old; else delete require.cache[electron];});
  const reset = require("./dist/connections").installConnections(()=>win,()=>"cached","", "");
  const call = (op,value)=>bridge({sender,senderFrame:sender.mainFrame},op,value);
  await call("owner","cached");
  await call("status");
  powerMonitor.emit("lock-screen");
  powerMonitor.emit("suspend");
  powerMonitor.emit("resume");
  await assert.rejects(call("status"));
  powerMonitor.emit("unlock-screen");
  await call("status");
  await call("owner",null);
  for(const name of ["lock-screen","unlock-screen","suspend","resume"]) {
    powerMonitor.emit(name);
    await assert.rejects(call("status"));
    await assert.rejects(call("client-ready"));
  }
  await call("owner","cached");
  reset();
  powerMonitor.emit("resume");
  await assert.rejects(call("status"));
});
