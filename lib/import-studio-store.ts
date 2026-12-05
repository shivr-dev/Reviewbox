import type { PackInput } from './import-audit';
import { assertWritable, currentNamespace, database, getMeta } from './store';

export type ImportEdits={questions:Record<number,unknown>;knowledge?:unknown[];manifest?:unknown};
export type ImportDraft={
  id:string;name:string;original:PackInput;file?:File;rawText?:string;edits:ImportEdits;
  undo:ImportEdits[];redo:ImportEdits[];rev:number;installed:boolean;updatedAt:string;
};
export type ImportDraftSummary={id:string;name:string;installed:boolean;updatedAt:string};
const indexKey=(ns:string)=>'import-studio-list:'+ns;
const draftKey=(id:string,ns:string)=>'import-studio:'+id+':'+ns;
export async function listImportDrafts(ns=currentNamespace()):Promise<ImportDraftSummary[]> {
  return (await getMeta(indexKey(ns)))??[];
}
export async function readImportDraft(id:string,ns=currentNamespace()):Promise<ImportDraft|undefined>{
  return getMeta(draftKey(id,ns));
}
export async function saveImportDraft(draft:ImportDraft,ns=currentNamespace()):Promise<ImportDraft>{
  assertWritable(ns);
  if(ns!==currentNamespace())throw Error('账户已切换');
  const db=await database(),tx=db.transaction('meta','readwrite');
  const key=draftKey(draft.id,ns);
  const [old,recent]=await Promise.all([tx.store.get(key),tx.store.get(indexKey(ns))]);
  if(ns!==currentNamespace()||(old?.rev??0)!==draft.rev){
    await tx.done;
    throw Error('这份草稿已在另一处更新，请重新打开。');
  }
  const next={...draft,rev:draft.rev+1,updatedAt:new Date().toISOString()};
  await tx.store.put(next,key);
  const row:ImportDraftSummary={id:next.id,name:next.name,installed:next.installed,updatedAt:next.updatedAt};
  await tx.store.put([row,...((recent??[]) as ImportDraftSummary[]).filter(x=>x.id!==draft.id)],indexKey(ns));
  await tx.done;
  return next;
}
export function draftInput(draft:ImportDraft):PackInput {
  return {...draft.original,
    questions:draft.original.questions.map((q,i)=>Object.hasOwn(draft.edits.questions,i)?draft.edits.questions[i]:q),
    knowledge:draft.edits.knowledge??draft.original.knowledge,
    manifest:draft.edits.manifest??draft.original.manifest,
  };
}
