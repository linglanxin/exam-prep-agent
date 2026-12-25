import type {Catalog,Source} from "../../../electron/finalsCatalog";
import type {Schedule} from "./exams";
import {nextExam} from "./exams";
import type {SubjectItem} from "./types";
export type {Catalog,Source};
export const labels:Record<Source["kind"],string>={audio:"原始音频",scope:"范围材料 · 待核",lesson:"课件与习题",practice:"往年与参考",guide:"AI 讲义",sprint:"冲刺讲义"};
export const clean=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/[（(]\s*\d{4}\s*(?:年)?版\s*[）)]/g,"").replace(/[\s·（）()_-]/g,"").replace(/^习近平新时代中国特色社会主义思想概论$/,"习概").replace(/微型计算机/g,"微机").replace(/与接口技术$/,"").replace(/(?<=[\u3400-\u9fff])[ab]$/,"");
export function courseFor(e:Schedule,subjects:SubjectItem[],available:string[]){
  const value=subjects.find(s=>s.subject_id===e.subject_id)?.name||e.title;
  const matches=available.filter(c=>clean(c)===clean(value));
  return matches.length===1?matches[0]:undefined;
}
export function today(exams:Schedule[],now:number,subjects:SubjectItem[],courses:string[]){
  return nextExam(exams,now).live.map(exam=>({exam,course:courseFor(exam,subjects,courses)}));
}
export function readingStart(rows:Source[]){
  const rank=(f:Source)=>f.kind==="sprint"&&/\.html?$/i.test(f.rel)?0:f.kind==="scope"?1:f.kind==="guide"&&/从这里开始|舒适阅读/.test(f.rel)?2:f.kind==="sprint"?3:4;
  return rows.filter(f=>!f.duplicate&&f.kind!=="audio").sort((a,b)=>rank(a)-rank(b)||a.rel.localeCompare(b.rel,"zh-CN"))[0];
}
export const canIndex=(f:Source)=>!f.duplicate&&/\.(md|markdown|pdf)$/i.test(f.rel)&&f.size<=50*1024*1024;
export function evidenceToken(f:Source){return JSON.stringify([f.rel,f.mtime,f.size]);}
