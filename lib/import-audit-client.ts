import {auditPack,type ImportAudit} from './import-audit';
export function auditImportInWorker(value:unknown,known:string[],signal?:AbortSignal):Promise<ImportAudit>{
  if(signal?.aborted)return Promise.reject(signal.reason);
  if(typeof Worker==='undefined')return Promise.resolve(auditPack(value,known));
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./import-audit.worker.ts',import.meta.url),{type:'module'});
    const finish=()=>{clearTimeout(timer);worker.terminate();signal?.removeEventListener('abort',abort);};
    const abort=()=>{finish();reject(signal?.reason??Error('已停止审核'));};
    const timer=setTimeout(()=>{finish();reject(Error('审核超时，原始资料已保留。'));},25000);
    signal?.addEventListener('abort',abort,{once:true});
    worker.onmessage=(e)=>{finish();if(e.data.error)reject(Error(e.data.error));else resolve(e.data.result);};
    worker.onerror=()=>{finish();reject(Error('本地审核工具暂未载入。原始资料已保留。'));};
    try{worker.postMessage({value,known});}catch(error){finish();reject(error);}
  });
}
