import { expect, it } from "vitest";
import { parseNote, portable, renderLinks } from "@/lib/wiki";
import type { MaterialItem } from "@/lib/types";

const course = [{filename:"教材.pdf",material_id:"book",folder:"资料"},
  {filename:"概念.md",material_id:"note",folder:"课程"}] as MaterialItem[];

it("binds aliases, PDF pages, headings and blocks, ignoring code and escapes",()=>{
  const body = "# 树\n[[教材.pdf#page=36|讲义]] [[概念#定义]] [[概念#^term]]\n\n"
    + "`[[内联]]`\n\n~~~\n[[代码]]\n~~~\n\n\\[[转义]]";
  const index = parseNote(body,{},course);
  expect(index.headings).toEqual(["树"]);
  expect(index.links.map(l=>l.anchor)).toEqual(["page=36","定义","^term"]);
  expect(index.links.map(l=>l.target)).toEqual(["book","note","note"]);
  expect(renderLinks(body,index.links)).toContain("[讲义](#wiki-");
  const exported = portable(body,index.links,course).result;
  expect(exported).toContain(".pdf#page=36)");
  const again=parseNote(exported,{},course);
  expect(again.links.map(l=>l.target)).toEqual(["book","note","note"]);
  expect(renderLinks(exported,again.links)).toContain("[讲义](#wiki-");
});

it("does not silently retarget ambiguous or removed names",()=>{
  const body="[[概念]]";
  const same=[...course,{...course[1],folder:"其他",material_id:"other"}];
  expect(parseNote(body,{},same).links[0].target).toBeNull();
  const first=parseNote(body,{folder:"课程"},same);
  expect(first.links[0].target).toBe("note");
  const removed = parseNote("prefix "+body,{},[same[2]],first.links);
  expect(removed.links[0].target).toBe("note");
  expect(portable("prefix "+body,removed.links,[same[2]]).unresolved).toEqual(["概念"]);
});

it("keeps relative links bound across edits, moves and renames",()=>{
  const body="[定义](./概念.md#定义)";
  const old=parseNote(body,{},course).links;
  const moved=[{...course[1],filename:"重点.md",folder:"第二章"},{...course[1],material_id:"new"}];
  const edited="多了一行\n"+body;
  const links=parseNote(edited,{},moved,old).links;
  expect(links[0].target).toBe("note");
  const exported=portable(edited,links,moved);
  expect(parseNote(exported.result,{},moved).links[0].target).toBe("note");
  expect(portable(edited,links,[...moved,{...moved[0],material_id:"duplicate"}]).unresolved).toEqual(["概念.md"]);
});
