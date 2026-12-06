'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Download, RotateCcw, RotateCw } from 'lucide-react';
import { normalizeRepeatedIssues, readyImportPack, type ImportAudit, type ImportIssue } from '@/lib/import-audit';
import { auditImportInWorker } from '@/lib/import-audit-client';
import { draftInput, saveImportDraft, type ImportDraft, type ImportEdits } from '@/lib/import-studio-store';
import { commitPackUpdate, currentNamespace, previewInstallPack } from '@/lib/store';
import { download } from '@/lib/importer';
import type { PackPlacement } from '@/lib/learning-eligibility';
import ImportPlacementFields from './import-placement-fields';
import type { Pack } from '@/lib/model';
import AdvancedAnswer, { PlainSubanswer } from './advanced-answer';
import QuestionVisual from './question-visual';
import MathText from './math-text';
import PackUpdateReview from './pack-update-review';
import { useReview } from './review-context';

const labels={schema:'结构',type:'题型',mapping:'知识映射',dependency:'依赖',answer:'答案',scoring:'评分',diagram:'图形',resource:'资源',duplicate:'重复',review:'待核验'};
const blocked=(list:ImportIssue[])=>list.some(e=>e.severity==='block');
const json=(input:unknown)=>JSON.stringify(input,null,2)??'null';
const pageSize=35;
export default function ImportStudioReview({initial,onBack,onSaved}:{
  initial:ImportDraft;onBack:()=>void;onSaved:(draft:ImportDraft)=>void;
}) {
  const {data,refresh}=useReview();
  const ns=useRef(currentNamespace()).current;
  const [draft,setDraft]=useState(initial),[report,setReport]=useState<ImportAudit>();
  const [busy,setBusy]=useState(false),[checking,setChecking]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [filter,setFilter]=useState<'all'|'blocked'|'ready'>('all'),[page,setPage]=useState(0);
  const [selected,setSelected]=useState(0),[answer,setAnswer]=useState(''),[editing,setEditing]=useState<'question'|'pack'|null>(null);
  const [raw,setRaw]=useState(''),[proposed,setProposed]=useState<ImportEdits>();
  const [versionReview,setVersionReview]=useState<Pack>();
  const [placement,setPlacement]=useState<PackPlacement>();
  const input=useMemo(()=>draftInput(draft),[draft]);
  const known=useMemo(()=>data.nodes.map(n=>n.id),[data.nodes]);
  useEffect(()=>{
    const controller=new AbortController();
    setChecking(true);
    void auditImportInWorker(input,known,controller.signal).then(result=>{
      if(!controller.signal.aborted){setReport(result);setChecking(false);}
    }).catch(e=>{if(!controller.signal.aborted){setError(e.message);setChecking(false);}});
    return ()=>controller.abort();
  },[input,known]);
  const rows=report?.rows??[], visible=rows.filter(r=>filter==='all'||blocked(r.issues)===(filter==='blocked'));
  const active=visible.find(r=>r.index===selected), displayedPage=Math.min(page,Math.max(0,Math.ceil(visible.length/pageSize)-1));
  const shown=visible.slice(displayedPage*pageSize,(displayedPage+1)*pageSize);
  const change=(index:number)=>{setSelected(index);setAnswer('');setEditing(null);setError('');};
  const hasIssues=!!report?.issues.length || !!active?.issues.length;
  const hasBlockedRows=rows.some(r=>blocked(r.issues));
  function movePage(next:number) {
    setPage(next);
    const row=visible[next*pageSize];
    if(row)change(row.index);
  }
  async function save(next:ImportDraft) {
    setBusy(true);setError('');setMessage('');
    try {
      const saved=await saveImportDraft(next,ns);
      if(ns!==currentNamespace())return;
      setDraft(saved);onSaved(saved);return saved;
    } catch(e){setError(e instanceof Error?e.message:'保存草稿失败');}
    finally{setBusy(false);}
  }
  async function apply(edits:ImportEdits) {
    if(await save({...draft,edits,undo:[...draft.undo.slice(-6),draft.edits],redo:[]})){
      setProposed(undefined);setEditing(null);setAnswer('');setMessage('修改已保存，正在重新校验。');
    }
  }
  async function markInstalled() {
    await save({...draft,installed:true});
    await refresh();setVersionReview(undefined);
    setMessage(hasBlockedRows || blocked(report?.issues??[])
      ? '合格题目已安装。待修复内容仍在本机草稿中。'
      : '学习包已安装。');
  }
  async function install(){
    if(!report||busy||checking)return;
    setBusy(true);setError('');
    try{
      const candidate=readyImportPack(input,report);
      if(!candidate)throw Error('暂无可以安装的题目。');
      const incomplete=report.usable<report.rows.length||blocked(report.issues);
      // Partial updates never archive an installed item merely because its replacement is quarantined.
      if(incomplete){
        const previous=data.packs.find(p=>p.id===candidate.manifest.id);
        const installed=new Set(previous?.questionIds??[]);
        const already=new Set(candidate.questions.map(q=>q.id));
        candidate.questions.push(...data.questions.filter(q=>installed.has(q.id)&&!already.has(q.id)));
        const nodes=new Set(candidate.knowledge.map(n=>n.id)), previousNodes=new Set(previous?.nodeIds??[]);
        candidate.knowledge.push(...data.nodes.filter(n=>previousNodes.has(n.id)&&!nodes.has(n.id)));
      }
      const preview=await previewInstallPack(candidate,ns);
      if(preview.changes.some(c=>c.conflict)){setVersionReview(candidate);return;}
      await commitPackUpdate(preview,{},placement);
      await markInstalled();
    }catch(e){setError(e instanceof Error?e.message:'安装暂未完成。');}
    finally{setBusy(false);}
  }
  function proposeBatch(){
    const questions={...draft.edits.questions};
    for(const row of rows)if(blocked(row.issues)){
      const before=input.questions[row.index],after=normalizeRepeatedIssues(before);
      if(json(before)!==json(after))questions[row.index]=after;
    }
    setProposed({...draft.edits,questions});
  }
  function proposedChanges(){
    try{
      const value=JSON.parse(raw);
      if(editing==='pack'){
        if(!value||!Array.isArray(value.knowledge)||!value.manifest)throw Error('请保留 manifest 和 knowledge。');
        setProposed({...draft.edits,manifest:value.manifest,knowledge:value.knowledge});
      }else{
        if(!value||typeof value!=='object'||Array.isArray(value))throw Error('单题需要一个 JSON 对象。');
        setProposed({...draft.edits,questions:{...draft.edits.questions,[selected]:value}});
      }
    }catch(e){setError(e instanceof Error?e.message:'JSON 无法读取。');}
  }
  const exportReport=()=>download('reviewbox-import-report.json',new Blob([json({
    manifest:report?.manifest,issues:report?.issues,questions:rows.filter(r=>r.issues.length).map(r=>({
      questionNumber:r.index+1,id:r.id,issues:r.issues,original:draft.original.questions[r.index],current:input.questions[r.index],
    })),
  })],{type:'application/json'}));
  if(versionReview)return <PackUpdateReview pack={versionReview} initialPlacement={placement} onCancel={()=>setVersionReview(undefined)} onDone={()=>void markInstalled()} />;
  return <section className="import-studio" onKeyDown={e=>{
    if(!e.altKey||editing||e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement)return;
    const index=visible.findIndex(r=>r.index===selected);
    const next=e.key==='ArrowDown'?index+1:e.key==='ArrowUp'?index-1:-1;
    if(visible[next]){e.preventDefault();setPage(Math.floor(next/pageSize));change(visible[next].index);}
  }}>
    <header className="import-studio-header">
      <button className="quiet import-studio-back" type="button" onClick={onBack}><ArrowLeft size={16}/>返回导入</button>
      <div className="import-studio-title">
        <h2>{report?.manifest?.title??draft.name}</h2>
        <p role="status">{checking?'正在校验内容…':`${report?.usable??0} 题可安装 · ${rows.length-(report?.usable??0)} 题待修复`}</p></div>
      <div className="import-studio-actions"><button className="quiet" disabled={checking||!report} onClick={exportReport}><Download size={16}/>导出审核报告</button>
        <button className="primary" type="button" disabled={checking||busy||!report?.usable||!report.manifest}
          onClick={()=>void install()}>{report?.usable===rows.length&&!blocked(report?.issues??[])?'安装学习包':'安装合格题目'}<ArrowRight size={16}/></button></div>
    </header>
    {report?.manifest && <ImportPlacementFields manifest={report.manifest} nodeIds={input.knowledge.flatMap(n=>n && typeof n==='object' && 'id' in n && typeof n.id==='string'?[n.id]:[])} value={placement} onChange={setPlacement}/>}
    {message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}
    <div className="import-studio-grid">
      <aside className="import-studio-list" aria-label="题目审核状态">
        <label>筛选题目<select value={filter} onChange={e=>{
          const next=e.target.value as typeof filter;
          setFilter(next);setPage(0);
          const row=rows.find(r=>next==='all'||blocked(r.issues)===(next==='blocked'));
          if(row)change(row.index);
        }}>
          <option value="all">全部题目</option><option value="blocked">待修复</option><option value="ready">可安装</option></select></label>
        <ol>{shown.map(row=><li key={row.index}><button type="button" className="quiet" aria-current={selected===row.index?'true':undefined} onClick={()=>change(row.index)}>
          <span>{row.index+1}. {row.title}</span><small>{blocked(row.issues)?'待修复':row.issues.length?'可安装 · 有提示':'可安装'}</small>
        </button></li>)}</ol>
        {visible.length>pageSize&&<div className="import-studio-pagination">
          <button className="quiet" disabled={!displayedPage} onClick={()=>movePage(displayedPage-1)}>上一页</button>
          <span>{displayedPage+1} / {Math.ceil(visible.length/pageSize)}</span>
          <button className="quiet" disabled={(displayedPage+1)*pageSize>=visible.length} onClick={()=>movePage(displayedPage+1)}>下一页</button>
        </div>}
      </aside>
      <section className="import-studio-preview" aria-label="正式作答组件预览">
        <h3>预览作答</h3>
        {active?.question&&!blocked(active.issues)?<>
          <h4><MathText>{active.question.prompt}</MathText></h4>
          {active.question.passage&&active.question.advanced?.kind!=='causal_chain'&&<blockquote><MathText>{active.question.passage}</MathText></blockquote>}
          <QuestionVisual question={active.question} stage="question"/>
          {active.question.advanced?<AdvancedAnswer key={selected} question={active.question} value={answer} onChange={setAnswer} mode="preview"/>:
            <PlainSubanswer key={selected} question={active.question} value={answer} onChange={setAnswer}/>}
        </>:<p>{visible.length?'先修正右侧问题，再预览答题交互。':'当前筛选没有题目。'}</p>}
      </section>
      <aside className="import-studio-audit" aria-label="字段与评分检查">
        <h3>检查与修复</h3>
        {!checking&&report&&!hasIssues&&<p className="import-studio-ready">当前题目与学习包未发现校验问题。</p>}
        {(!!draft.undo.length||!!draft.redo.length||hasBlockedRows)&&<div className="import-studio-repairs">
          <button className="quiet" type="button" disabled={busy||!draft.undo.length} aria-label="撤销编辑" onClick={()=>void save({
            ...draft,edits:draft.undo.at(-1)!,undo:draft.undo.slice(0,-1),redo:[...draft.redo,draft.edits],
          })}><RotateCcw size={16}/></button>
          <button className="quiet" type="button" disabled={busy||!draft.redo.length} aria-label="重做编辑" onClick={()=>void save({
            ...draft,edits:draft.redo.at(-1)!,undo:[...draft.undo,draft.edits],redo:draft.redo.slice(0,-1),
          })}><RotateCw size={16}/></button>
          {hasBlockedRows&&<button className="secondary" type="button" disabled={busy||checking} onClick={proposeBatch}>批量修复格式</button>}
        </div>}
        <IssueList issues={report?.issues??[]} title="包与知识点"/>
        <IssueList issues={active?.issues??[]} title={active?'第 '+(active.index+1)+' 题':'所选题目'}/>
        <div className="import-studio-tools">
          <button className="quiet" type="button" disabled={!active} onClick={()=>{setEditing('question');setRaw(json(input.questions[selected]));}}>编辑本题</button>
          <button className="quiet" type="button" onClick={()=>{setEditing('pack');setRaw(json({manifest:input.manifest,knowledge:input.knowledge}));}}>编辑包与知识点</button>
          {draft.file&&<button className="quiet" type="button" onClick={()=>download(draft.file!.name,draft.file!)}>下载原始文件</button>}
        </div>
        {editing&&<label className="structured-field"><span>{editing==='pack'?'学习包与知识点 JSON':'当前题目 JSON'}</span>
          <textarea aria-label="JSON 编辑器" spellCheck={false} rows={13} value={raw} onChange={e=>setRaw(e.target.value)}/>
          <button type="button" className="secondary" onClick={proposedChanges}>查看修改对比</button></label>}
        {proposed&&(()=>{
          const changed=Object.keys(proposed.questions).filter(key=>json(proposed.questions[+key])!==json(draft.edits.questions[+key]));
          const packChanged=proposed.knowledge!==draft.edits.knowledge||proposed.manifest!==draft.edits.manifest;
          const overview=packChanged?{manifest:input.manifest,knowledge:input.knowledge}:input.questions[changed.length>1?+changed[0]:selected];
          const after=packChanged?{manifest:proposed.manifest,knowledge:proposed.knowledge}:proposed.questions[changed.length>1?+changed[0]:selected];
          return <section className="import-studio-diff"><h4>{packChanged?'包与知识点对比':'预计修改 '+changed.length+' 题'}</h4>
            {(changed.length>0||packChanged)&&<div><label>原内容<textarea readOnly rows={7} value={json(overview)}/></label>
              <label>修改后<textarea readOnly rows={7} value={json(after)}/></label></div>}
            <button className="primary" type="button" disabled={busy||!changed.length&&!packChanged} onClick={()=>void apply(proposed)}>保存并重新校验</button>
            <button className="quiet" type="button" onClick={()=>setProposed(undefined)}>取消</button>
          </section>;
        })()}
      </aside>
    </div>
  </section>;
}
function IssueList({issues,title}:{issues:ImportIssue[];title:string}){
  return issues.length?<section className="import-issue-list"><h4>{title} · {issues.length}</h4><ul>
    {issues.map((issue,i)=><li key={i} data-severity={issue.severity}><strong>{labels[issue.category]}</strong>
      <code>{issue.path}</code><span>{issue.message}</span><small>原值 {issue.value}</small><small>{issue.repair}</small>
    </li>)}</ul></section>:null;
}
