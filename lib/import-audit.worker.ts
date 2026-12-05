import { auditPack } from './import-audit';
self.onmessage=(event:MessageEvent<{value:unknown; known:string[]}>)=>{
  try{self.postMessage({result:auditPack(event.data.value,event.data.known)});}
  catch(error){self.postMessage({error:error instanceof Error?error.message:'审核暂未完成'});}
};
