'use client';
import {NaviButton} from './navi-workspace';
import NaviSourceWorkspace from './navi-source-workspace';
import {subjectLabel as subjectName} from '@/lib/presentation';
import {formatDate,tr} from '@/lib/i18n';
import {ArrowLeft, ArrowRight, ChevronRight, Package, Upload} from 'lucide-react';
import {useEffect,useState} from 'react';
import {useReview} from './review-context';
import {SUBJECTS,type Pack} from '@/lib/model';
import {reusable} from '@/lib/learning-intelligence';
import {buildQueue} from '@/lib/engine';
import {parseWorkspaceRoute} from '@/lib/workspace-route';
import {watchRequest} from '@/lib/watch-client';
import {downloadPack,validatePack} from '@/lib/importer';
import {installedWatchPackage} from '@/lib/watch-package';
import {undoPackUpdate,allRecords,currentNamespace,getMeta,inspectPackRemoval,removeInstalledPack,undoPackRemoval} from '@/lib/store';
import {Dialog,DialogContent,DialogTitle,DialogDescription} from './ui/dialog';
import {packVersions} from '@/lib/pack-versions';
import PackUpdateReview from './pack-update-review';
import PublicPackLibrary from './public-pack-library';
import WatchPackageCard from './watch-package-card';
import { Choice } from './shared';
import { eligibleQuestions } from '@/lib/learning-eligibility';
export default function PackWorkspace({onImport,request=watchRequest,embedded=false}:{onImport:()=>void;request?:typeof watchRequest;embedded?:boolean}) {
  const {data,refresh,cloudUser,section,subject,navigate,start}=useReview();
  const selectedSubject=SUBJECTS.find(item=>item.id===subject)?.id??'all';
  const [view,setView]=useState(section==='discover'?'discover':section==='packs-devices'?'devices':'installed'),[search,setSearch]=useState(''),[filter,setFilter]=useState<string>(selectedSubject),[sort,setSort]=useState('name'),[page,setPage]=useState(0),[candidate,setCandidate]=useState<Pack|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{setFilter(selectedSubject);setPage(0);},[selectedSubject]);
  const [updates,setUpdates]=useState<Record<string,string>>({});
  const [history,setHistory]=useState<any[]>([]);
  const [failures,setFailures]=useState<Record<string,string>>({});
  const [removal,setRemoval]=useState<Awaited<ReturnType<typeof inspectPackRemoval>>|null>(null),[removed,setRemoved]=useState('');
  useEffect(()=>{let live=true;const ns=currentNamespace();void Promise.all(data.packs.map(async p=>[p.id,await getMeta('pack-update-error:'+ns+':'+p.id)])).then(entries=>{if(live&&ns===currentNamespace())setFailures(Object.fromEntries(entries));});return()=>{live=false;};},[data.packs,candidate]);
  useEffect(()=>{setCandidate(null);setUpdates({});setError('');},[cloudUser?.id]);
  useEffect(()=>{let live=true;const ns=currentNamespace();void allRecords(ns).then(rows=>{if(live&&ns===currentNamespace())setHistory(packVersions(rows).map(r=>r.payload));});return()=>{live=false;};},[data.packs,cloudUser?.id]);
  useEffect(()=>{let live=true;if(cloudUser)void request('pack-list').then(r=>{if(live)setUpdates(Object.fromEntries(r.packs.map((p:any)=>[p.id,p.version])));}).catch(()=>{});return()=>{live=false;};},[cloudUser?.id]);
  const all=data.packs.filter(p=>!['review-core','review-framework'].includes(p.id));
  const target = embedded && ['pack','packs'].includes(section ?? '') && typeof window !== 'undefined'
    ? parseWorkspaceRoute(window.location.hash).target : undefined;
  const opened = target ? all.find(item => item.id === target || (item as {publicId?:string}).publicId === target) : undefined;
  const detail = !!opened || (embedded && section === 'pack');
  const visit = (destination: 'installed' | 'devices' | 'discover') => {
    if (embedded) navigate('subjects',selectedSubject,destination === 'installed' ? 'packs' : destination === 'devices' ? 'packs-devices' : 'discover');
    else setView(destination);
  };
  const rows=all.filter(p=>(filter==='all'||p.subject===filter)&&(p.title+' '+p.description).toLowerCase().includes(search.toLowerCase())).sort((a,b)=>sort==='version'?b.version.localeCompare(a.version,undefined,{numeric:true}):a.title.localeCompare(b.title,'zh-CN'));
  const total=Math.max(1,Math.ceil(rows.length/12)),current=Math.min(page,total-1);
  async function act(work:()=>Promise<void>){setBusy(true);setError('');try{await work();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  function packInfo(pack: Pack['manifest']) {
    const count = (pack.questionIds ?? []).filter(id => data.questions.some(question => question.id === id)).length;
    const update = updates[(pack as {publicId?:string}).publicId ?? ''];
    const hasUpdate = !!update && update !== pack.version;
    return <>
      <span className="pack-row-title"><strong>{pack.title}</strong><small>v{pack.version} · {pack.questionIds
        ? tr('common:{{v0}} 题',{v0:count}) : tr('library:题目清单待补全')}</small></span>
      <span className={'pack-status '+(failures[pack.id] ? 'pack-status-error' : hasUpdate ? 'pack-status-update' : '')}>{failures[pack.id]
        ? tr('library:更新失败') : hasUpdate ? tr('common:有更新') : tr('common:已安装')}</span>
    </>;
  }
  function packContents(pack: Pack['manifest'], forPage = false) {
    const {publicId,installationId} = pack as Pack['manifest'] & {publicId?:string;installationId?:string};
    const versions = history.filter(entry => entry.packId === pack.id).sort((a,b) => b.at.localeCompare(a.at));
    const historyRows = versions.map(version => <div className="pack-history" key={version.id}>
      <span className="pack-history-meta"><strong>v{version.version}</strong><time dateTime={version.at}>{formatDate(version.at)}</time></span>
      <div className="pack-history-actions">
      <button className="text-button" disabled={busy||version.incomplete} onClick={() => setCandidate(version.source)}>{tr('library:预览 / 回滚此版本')}</button>
      {installationId===version.id && <button className="text-button" disabled={busy} onClick={() => void act(async () => {
        await undoPackUpdate(version.id); await refresh();
      })}>{tr('library:撤销这次更新')}</button>}
      </div>
    </div>);
    const versionTitle = tr('library:版本历史（') + versions.length + '）';
    const packQuestions = new Set(pack.questionIds ?? []);
    const practice = eligibleQuestions(data, data.questions, {mode:'practice'}).filter(q => packQuestions.has(q.id) && !q.examTask && reusable(q));
    return <NaviSourceWorkspace target={{type:'pack',id:pack.id}} subject={pack.subject}>
      <div className={forPage?'rb-pack-detail-lead':undefined}>
      <div className={forPage?'rb-pack-detail-story':undefined}>
        {forPage&&<>
          <p className="rb-pack-detail-meta">{subjectName(pack.subject)} · v{pack.version}</p>
          <h2>{pack.title}</h2>
        </>}
        {pack.description&&<p className="rb-pack-description">{pack.description}</p>}
        <NaviButton target={{type:'pack',id:pack.id}}/>
        {failures[pack.id] && <p role="alert" className="pack-error">{failures[pack.id]}{tr('library:。原版本已保留。')}</p>}
      </div>
      <div className={forPage?'rb-pack-detail-actions':'button-row'}>
        {!!practice.length && <button className="primary" onClick={() => {
          const queue = buildQueue({...data, questions:practice}, {practice:true, limit:12});
          start(queue.length ? queue : practice.slice(0, 12).map(question =>
            ({question, reason:pack.title, priority:1})), 'review', pack.title);
        }}>{tr('library:pack.practice')}<ArrowRight size={16} /></button>}
        {publicId && <button className={practice.length ? 'secondary' : 'primary'} disabled={busy} onClick={() => void act(async () => {
          const result = await request('pack-get',{id:publicId});
          const next = validatePack(result.pack);
          setCandidate({...next,manifest:{...next.manifest,publicId} as Pack['manifest']});
        })}>{tr('library:检查公共更新')}</button>}
        <button className="secondary" onClick={onImport}>{tr('library:导入新版 / 检查更新')}</button>
        <button className="secondary" disabled={busy} onClick={() => void act(async () => downloadPack(installedWatchPackage(data,pack.id)))}>{tr('library:导出此包')}</button>
        <button className="text-button danger" disabled={busy} onClick={() => void act(async () => setRemoval(await inspectPackRemoval(pack.id)))}>{tr('library:移除学习包')}</button>
      </div>
      </div>
      {forPage ? (versions.length>0||!!pack.changelog)&&<section className="rb-pack-versions">
        <h3>{versions.length?versionTitle:tr('library:更新记录：')}</h3>
        {pack.changelog&&<p>{pack.changelog}</p>}
        {historyRows}
      </section> : <>
        {pack.changelog&&<p className="muted">{tr('library:更新记录：')}{pack.changelog}</p>}
        {!!versions.length&&<details><summary>{versionTitle}</summary>{historyRows}</details>}
      </>}
    </NaviSourceWorkspace>;
  }
  return <section className={'pack-workspace' + (embedded ? ' rb-pack-workbench' : '')}>
    {embedded ? <header className="rb-pack-workbench-head">
      {detail ? <button className="quiet" onClick={() => visit('installed')}><ArrowLeft size={16}/>{tr('common:我的学习包')}</button>
        : view === 'installed' ? <><h2>{tr('common:我的学习包')}</h2>
        <div className="button-row">
          <button className="quiet" onClick={()=>visit('discover')}>{tr('library:发现')}</button>
          <button className="quiet" onClick={()=>visit('devices')}>{tr('library:设备同步')}</button>
          {all.length > 0 && <button className="primary" onClick={onImport}><Upload size={16}/>{tr('library:导入学习包')}</button>}
        </div></> : <button className="quiet" onClick={()=>visit('installed')}><ArrowLeft size={16}/>{tr('common:我的学习包')}</button>}
    </header> : <nav className="pack-subnav" aria-label={tr('library:学习包视图')}>{[['installed',tr('library:已安装')],['discover',tr('library:发现')],['devices',tr('library:设备同步')]].map(([id,label])=><button key={id} aria-current={view===id?'page':undefined} onClick={()=>setView(id)}>{label}{id==='installed'?` · ${all.length}`:''}</button>)}</nav>}
    {error&&<p role="alert" className="pack-error">{error}</p>}
    {removed&&<div role="status" className="pack-removal-result">{tr("library:学习包已移除，学习历史和成绩已保留。")}<button disabled={busy} onClick={()=>void act(async()=>{await undoPackRemoval(removed);setRemoved('');await refresh();})}>{tr("library:撤销删除（10 分钟内）")}</button></div>}
    <Dialog open={!!removal} onOpenChange={open=>{if(!open&&!busy)setRemoval(null);}}><DialogContent><DialogTitle>{tr("library:移除学习包")}</DialogTitle><DialogDescription>{tr("library:只移除此包独有的学习内容。历史作答、成绩、个人笔记和版本历史会保留。")}</DialogDescription>{removal&&<><h3>{removal.manifest.payload.title} · v{removal.manifest.payload.version}</h3><dl className="pack-removal-counts"><dt>{tr("library:移出题库")}</dt><dd>{removal.questions.length}{tr("library:题")}</dd><dt>{tr("library:移除独有知识点 / 资料")}</dt><dd>{removal.nodes.length} / {removal.materials.length}</dd><dt>{tr("library:保留共享题目")}</dt><dd>{removal.sharedQuestionCount}{tr("library:题")}</dd><dt>{tr("library:保留历史作答")}</dt><dd>{removal.eventCount}{tr("library:条")}</dd><dt>{tr("library:保留关联课程")}</dt><dd>{removal.courses.length}{tr("library:门")}</dd></dl><p>{tr("library:此包独有题目将退出后续练习和未完成任务。其他设备联网同步后也会移除。")}</p>{error&&<p role="alert">{error}</p>}<div className="button-row"><button className="secondary" disabled={busy} onClick={()=>setRemoval(null)}>{tr("library:取消")}</button><button className="destructive" disabled={busy} onClick={()=>void act(async()=>{const id=await removeInstalledPack(removal);setRemoved(id);setRemoval(null);await refresh();})}>{busy?tr("library:正在移除…"):tr("library:确认移除")}</button></div></>}</DialogContent></Dialog>
    {candidate?<PackUpdateReview pack={candidate} onCancel={()=>setCandidate(null)} onDone={()=>setCandidate(null)}/>:detail ? (
      opened ? <article className="rb-pack-detail">
        {packContents(opened,true)}
      </article> : <p role="status">{tr('library:packNotFound')}</p>
    ):view==='discover'?<PublicPackLibrary request={request}/>:view==='devices'?<WatchPackageCard request={request}/>:<>
      {all.length > 0 && <div className="pack-toolbar"><input aria-label={tr("library:搜索学习包")} placeholder={tr("library:搜索我的学习包")} value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/><Choice label={tr('library:筛选学科')} className="rb-pack-subject-switcher" popupClassName="rb-study-select-menu" value={filter} onChange={value=>{setFilter(value);setPage(0);}} options={[{value:'all',label:tr('library:全部学科')},...[...new Set([selectedSubject,...all.map(p=>p.subject)])].filter(s=>s!=='all').map(s=>({value:s,label:subjectName(s)}))]}/><select aria-label={tr("library:学习包排序")} value={sort} onChange={e=>{setSort(e.target.value);setPage(0);}}><option value="name">{tr("library:按名称")}</option><option value="version">{tr("library:按版本")}</option></select></div>}
      {!rows.length && <div className="pack-empty rb-pack-empty">
        <Package size={41} aria-hidden="true" />
        <h3>{all.length ? tr('library:没有匹配的学习包') : tr('library:你的学习包会出现在这里')}</h3>
        <div className="button-row"><button className="primary" onClick={onImport}><Upload size={16}/>{tr('library:导入学习包')}</button>
          <button className="quiet" onClick={() => visit('discover')}>{tr('library:发现公共学习包')}<ArrowRight size={16}/></button>
        </div>
      </div>}
      <div className="pack-installed-list">{rows.slice(current*12,current*12+12).map(pack => embedded ? (
        <button className="pack-installed-row rb-pack-open" type="button" key={pack.id} onClick={() => navigate('subjects',selectedSubject,'pack',pack.id)}>
          {packInfo(pack)}<ChevronRight className="pack-chevron" aria-hidden="true"/>
        </button>
      ) : <details className="pack-installed-row" key={pack.id}>
        <summary>{packInfo(pack)}<ChevronRight className="pack-chevron" aria-hidden="true"/></summary>
        <div className="pack-row-body">{packContents(pack)}</div>
      </details>)}</div><footer className="pack-pagination"><button disabled={current===0} onClick={()=>setPage(current-1)}>{tr("library:上一页")}</button><span>{current+1} / {total}</span><button disabled={current+1>=total} onClick={()=>setPage(current+1)}>{tr("library:下一页")}</button></footer>
    </>}
  </section>;
}
