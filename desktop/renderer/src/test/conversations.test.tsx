import {renderHook,waitFor} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {useTutorControls} from "@/components/TutorControls";
import {api} from "@/lib/api";
const key='reading:["user","course"]:sessions:codex-cli';
const data=[{id:"old",name:"复习",messages:[{id:"m",role:"assistant",status:"pending",content:""}]}];
afterEach(()=>{vi.restoreAllMocks();localStorage.removeItem(key);});
it.each([true,false])("removes legacy data only after a successful encrypted write (%s)",async success=>{
  localStorage.setItem(key,JSON.stringify(data));
  vi.spyOn(api,"conversations").mockResolvedValue({version:0,sessions:[]});
  const save=vi.spyOn(api,"saveConversations").mockImplementation(async()=>{
    if(!success) throw Error("unavailable");
    return {version:1};
  });
  const {result}=renderHook(()=>useTutorControls(key,null,1,[],[],"user","course"));
  await waitFor(()=>expect(save).toHaveBeenCalledWith("course","user","codex-cli",0,expect.any(Array)));
  expect(result.current.current.messages[0].status).toBe("stopped");
  await waitFor(()=>expect(localStorage.getItem(key)).toBe(success?null:JSON.stringify(data)));
  expect(!!result.current.storageError).toBe(!success);
});
