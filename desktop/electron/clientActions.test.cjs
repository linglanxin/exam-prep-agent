// Run after npm run build:electron. No account, CLI or HTTP service is used.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const adapter = require("./dist/codexClient.js");
const {clientActions} = require("./dist/clientActions.js");

test("official client isolation, cancellation, source validation and no fallback", async t=>{
  let turns=0;
  let signedIn=true;
  let prompt=null;
  let active=true;
  const state=clientActions(()=>active,"http://127.0.0.1:18765","test-only");
  const request={id:"turn-1",subject:"sub_one",context:{query:"问题",mode:"concept"}};
  t.mock.method(adapter,"inspectCodex",async()=>({bin:"mock",loggedIn:signedIn,version:"fixture",validatedBuild:true}));
  t.mock.method(adapter,"promptCodex",async(_bin,text,signal)=>{
    turns++;
    if(text==="cancel") return new Promise((_resolve,reject)=>signal.addEventListener("abort",()=>reject(Error("cancelled"))));
    if(text==="error") throw Error("quota");
    return "依据 [S1] [S99]";
  });
  const fetchMock=t.mock.method(global,"fetch",async (url,options)=>{
    assert.equal(url,"http://127.0.0.1:18765/local/subjects/sub_one/client-context");
    assert.equal(options.headers["X-Local-Token"],"test-only");
    return {ok:true,json:async()=>({answer_md:"不发送",prompt,sources:[{ref_id:"S1"}]})};
  });
  await assert.rejects(state.invoke("client-ask",request),/验证/);
  assert.equal(fetchMock.mock.callCount(),0);
  assert.equal((await state.invoke("client-status")).verified,true);
  assert.equal((await state.invoke("client-ask",request)).answer_md,"不发送");
  assert.equal(turns,0);
  prompt="text";
  const answer=await state.invoke("client-ask",request);
  assert.equal(answer.answer_md,"依据 [S1] ");
  assert.ok(!("prompt" in answer));
  prompt="error";
  await assert.rejects(state.invoke("client-ask",request),/quota/);
  assert.equal(turns,2);
  prompt="cancel";
  const pending=state.invoke("client-ask",request);
  await new Promise(resolve=>setImmediate(resolve));
  await state.invoke("client-stop",request);
  await assert.rejects(pending,/cancelled/);
  t.mock.method(adapter,"logoutCodex",async()=>{signedIn=false;});
  assert.equal((await state.invoke("client-logout")).loggedIn,false);
  await assert.rejects(state.invoke("client-ask",request),/验证/);
  assert.equal(await state.invoke("client-ready"),false);
  assert.equal(turns,3);
  assert.equal(fetchMock.mock.callCount(),4);
});
