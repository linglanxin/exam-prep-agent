const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs/promises"),path=require("node:path"),os=require("node:os");
const {readCatalog,changes}=require("./dist/finalsCatalog");
async function fixture(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"finals-fixture-"));
  t.after(async()=>{if(!root.startsWith(path.join(os.tmpdir(),"finals-fixture-")))throw Error("invalid fixture");await fs.rm(root,{recursive:true,force:true});});
  async function put(rel,text){const target=path.join(root,rel);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,text);}
  await put("示例课/01 录音/a.wav","example audio");
  await put("示例课/01 录音/b.wav","example audio");
  await put("示例课/01 录音/考试范围.md","# A");
  await put("示例课/02 课件及习题/练习.md","# original");
  await put("示例课/03 往年试卷/旧卷.zip","archive not read");
  await put("示例课/04 AI/讲义.html","<h1>hi</h1>");
  await put("期末突击复习/01_示例课/手册.html","<p>guide</p>");
  await put("示例_期末完整复习资料/示例课_期末完整复习资料.pdf","compiled materials");
  await put("示例_期末完整复习资料/班级比较（示例课）.md","not an individual guide");
  await put("其他资料/私人.md","do not enumerate");
  return {root,put};
}
test("scans only known subject/source trees, marks exact duplicates and compares incremental updates",async t=>{
  const {root,put}=await fixture(t);
  const readdir=fs.readdir.bind(fs);
  t.mock.method(fs,"readdir",(...args)=>{assert.notEqual(args[0],path.join(root,"其他资料"));return readdir(...args);});
  const c=await readCatalog(root);
  assert.deepEqual(c.subjects,["示例课"]);assert.equal(c.files.length,7);assert.equal(c.files.find(f=>f.rel.endsWith("期末完整复习资料.pdf")).kind,"guide");
  assert.deepEqual(c.files.filter(f=>f.duplicate).map(f=>f.kind),["audio"]);
  assert.equal(c.files.filter(f=>f.kind==="scope").length,1);
  assert.equal(c.files.filter(f=>f.kind==="sprint").length,1);
  assert.equal(changes(c,await readCatalog(root,c)).unchanged,7);
  await put("示例课/02 课件及习题/练习.md","# different version");
  assert.equal(changes(c,await readCatalog(root,c)).changed,1);
});
test("desktop IPC uses preview then confirm, isolates readers, preserves originals and requires renewed preview for changed files",async t=>{
  const {root,put}=await fixture(t);const userData=await fs.mkdtemp(path.join(os.tmpdir(),"finals-state-"));t.after(()=>fs.rm(userData,{recursive:true,force:true}));
  let handler;const sender={mainFrame:{}},opened=[];
  const key=require.resolve("electron"),prev=require.cache[key];require.cache[key]={exports:{app:{getPath:()=>userData},ipcMain:{handle:(_,cb)=>{handler=cb;}},dialog:{showOpenDialog:async()=>({filePaths:[root]})},shell:{openPath:async p=>{opened.push(p);return "";}}}};
  t.after(()=>{if(prev)require.cache[key]=prev;else delete require.cache[key];});
  const reset=require("./dist/finalsWorkspace").installFinals(()=>({webContents:sender}));
  const call=(op,v,reader="demo")=>handler({sender,senderFrame:sender.mainFrame},op,reader,v);
  assert.equal(await call("load"),null);const p=await call("preview");
  assert.equal(await call("load"),null);await assert.rejects(call("apply",p.token,"different"));
  await call("apply",p.token);assert.deepEqual((await call("load")).subjects,["示例课"]);
  await call("open","期末突击复习/01_示例课/手册.html");assert.equal(opened.length,1);
  await assert.rejects(call("read","示例课/01 录音/a.wav"));
  const md="示例课/02 课件及习题/练习.md";assert.equal(String(await call("read",md)),"# original");
  await put(md,"# amended");await assert.rejects(call("read",md),/已变/);
  assert.equal((await call("refresh")).changes.changed,1);
  const newer=await call("refresh");reset();await assert.rejects(call("apply",newer.token));
});
