'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUp, ArrowDown, CalendarDays, Check, Pencil, Plus, Undo2, X } from 'lucide-react';
import { tr } from '@/lib/i18n';
import { subjectLabel } from '@/lib/presentation';
import type { Subject } from '@/lib/model';
import { buildQueue } from '@/lib/engine';
import { currentNamespace } from '@/lib/store';
import { curriculumState, saveCurriculum } from '@/lib/curriculum-client';
import {
  blankCurriculum, createLearningEligibility, curriculumId, examRegimes, lifecycleStates,
  subjectCurriculum, type CurriculumState, type ExamRegime, type Lifecycle,
} from '@/lib/learning-eligibility';
import { useReview } from './review-context';

export const curriculumText = (key: string, values?: Record<string, unknown>) => tr('subjects:curriculum.' + key, values);
const t = curriculumText;

type PhaseIntent = 'end' | 'keep' | 'cumulative';
export default function CurriculumWorkspace({ subject, intent }: { subject: Subject; intent?: PhaseIntent }) {
  const { data } = useReview();
  const persisted = subjectCurriculum(data, subject);
  return <CurriculumEditor key={subject + ':' + (persisted?.revision ?? '') + ':' + intent} subject={subject} intent={intent}/>;
}

function CurriculumEditor({ subject, intent }: { subject: Subject; intent?: PhaseIntent }) {
  const { data, refresh, navigate, start } = useReview();
  const current = subjectCurriculum(data, subject);
  const [draft, setDraft] = useState<CurriculumState>(() => {
    const base=current ? curriculumState(current) : blankCurriculum();
    if (intent==='cumulative') return {...base,regime:'cumulative'};
    if (!intent || !base.current) return base;
    const phases=base.phases.map(p=>p.id===base.current?{...p,ended:true}:p);
    return {...base,phases,current:phases.slice(phases.findIndex(p=>p.id===base.current)+1).find(p=>!p.ended)?.id};
  });
  const [busy, setBusy] = useState(false);
  const [editingPhase,setEditingPhase] = useState<string>();
  const editTitle = useRef<HTMLInputElement>(null);
  const editToggle = useRef<HTMLButtonElement>(null);
  useEffect(()=>{ if(editingPhase) editTitle.current?.focus(); }, [editingPhase]);
  const [view,setView] = useState<'phases'|'topics'|'packs'>('phases');
  const [error, setError] = useState('');
  const [chapter, setChapter] = useState('');
  const [packFilter, setPackFilter] = useState('');
  const [selectedPacks, setSelectedPacks] = useState<string[]>([]);
  const [packPhase,setPackPhase] = useState('');
  const [history, setHistory] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [bulk, setBulk] = useState<Lifecycle>('archived');
  const [examId, setExamId] = useState('');
  const [exceptionIds,setExceptionIds] = useState<string[]>([]);
  const origin = useRef(currentNamespace());
  const saving = useRef(false);
  const nodes = data.nodes.filter(n => n.subject === subject);
  const packs = data.packs.filter(p => p.subject === subject || p.nodeIds?.some(id => nodes.some(n => n.id === id)));
  const previous = createLearningEligibility(data, { mode: 'practice' });
  const proposed = createLearningEligibility({ ...data, jobs: [
    ...(data.jobs ?? []).filter(j => j.id !== curriculumId(subject)),
    { ...draft, kind: 'curriculum', id: curriculumId(subject), subject },
  ] }, { mode: 'practice' });
  const filtered = nodes.filter(n => (!chapter || n.chapter === chapter) &&
    (!packFilter || packs.find(p => p.id === packFilter)?.nodeIds?.includes(n.id)) &&
    (!history || !previous.node(n).allowed));
  const selectedTopics = new Set(checked);
  const selectedIds = filtered.filter(n=>selectedTopics.has(n.id)).map(n=>n.id);
  const selectedCount = selectedIds.length;
  const allTopicsSelected = filtered.length>0 && selectedCount===filtered.length;
  const activePhase = draft.phases.find(p=>p.id===draft.current);
  const eligibleCount = nodes.filter(n=>proposed.node(n).allowed).length;
  const differences = nodes.filter(n => {
    const before = previous.state(n), after = proposed.state(n);
    return before.lifecycle !== after.lifecycle || before.phaseId !== after.phaseId || before.active !== after.active;
  });
  const dirty = (examId !== '' && exceptionIds.length > 0) ||
    JSON.stringify(draft) !== JSON.stringify(current ? curriculumState(current) : blankCurriculum());
  function modifyNodes(ids: string[], patch: { phaseId?: string; lifecycle?: Lifecycle }) {
    setDraft(old => ({ ...old, nodes: { ...old.nodes, ...Object.fromEntries(
      ids.map(id => [id, { ...old.nodes[id], ...patch }]),
    ) } }));
  }
  async function save(undo = false) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await saveCurriculum(subject, current?.revision, draft, origin.current, undo,
        examId ? {examId,nodeIds:exceptionIds} : undefined);
      if (origin.current === currentNamespace()) {
        if (intent) navigate('subjects',subject,'curriculum');
        await refresh();
      }
    } catch (e) {
      setError(t(e instanceof Error && e.message === 'curriculum.conflict' ? 'conflict' : 'invalid'));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return <section className="curriculum-desk">
    <header className="curriculum-heading">
      <button type="button" className="quiet curriculum-back" onClick={() => navigate('subjects', subject, 'subjects')}>
        <ArrowLeft size={16} aria-hidden="true"/>{subjectLabel(subject)}
      </button>
      <div className="curriculum-heading-line">
        <h2>{t('title')}</h2>
        {current?.undo && !dirty && <button type="button" className="quiet" disabled={busy} onClick={()=>void save(true)}>
          <Undo2 size={16} aria-hidden="true"/>{t('undo')}
        </button>}
      </div>
    </header>
    <nav className="curriculum-nav" data-view={view} aria-label={t('title')}>
      {(['phases','topics','packs'] as const).map(key=><button key={key} type="button"
        className="quiet" aria-current={view===key?'page':undefined} onClick={()=>setView(key)}>
        {key==='packs'?tr('library:学习包'):t(key)}
      </button>)}
    </nav>

    <div className="curriculum-pane" key={view}>
      {view==='phases' && <div className="curriculum-stage-layout">
        <div className="curriculum-stage-main">
          <div className="curriculum-current">
            <CalendarDays size={23} aria-hidden="true"/>
            <div className="curriculum-current-copy" key={activePhase?.id??'unassigned'}>
              <p>{activePhase?t('current'):t('noCurrent')}</p>
              {activePhase && <h3>{activePhase.title||t('unnamed')}</h3>}
              {activePhase && <small>{[activePhase.year,activePhase.term].filter(Boolean).join(' · ')}</small>}
            </div>
            <span>{t('summary',{count:eligibleCount})}</span>
          </div>
          <fieldset className="curriculum-fieldset curriculum-phases" disabled={busy}>
            <div className="curriculum-list-heading">
              <h3>{t('phaseList')}</h3>
              <button type="button" className="secondary" onClick={()=>{
                const id=crypto.randomUUID(), last=draft.phases.at(-1);
                setDraft(old=>({...old,current:old.current??id,phases:[...old.phases,
                  {id,year:last?.year??'',term:last?.term??'',title:'',ended:false}]}));
                setEditingPhase(id);
              }}><Plus size={16} aria-hidden="true"/>{t('add')}</button>
            </div>
            <ol className="curriculum-phase-list">
              {draft.phases.map((phase,index)=>{
                const editing=editingPhase===phase.id;
                const current=draft.current===phase.id;
                const editorId='curriculum-editor-'+phase.id;
                const change=(patch:Partial<typeof phase>)=>setDraft(old=>({
                  ...old,current:patch.ended&&old.current===phase.id?undefined:old.current,
                  phases:old.phases.map(p=>p.id===phase.id?{...p,...patch}:p),
                }));
                const move=(offset:number)=>setDraft(old=>{
                  const phases=[...old.phases];
                  [phases[index],phases[index+offset]]=[phases[index+offset],phases[index]];
                  return {...old,phases};
                });
                return <li key={phase.id} data-current={current||undefined}>
                  <div className="curriculum-phase-row">
                    <span className="curriculum-phase-marker" aria-hidden="true">{current&&<Check size={13}/>}</span>
                    <div className="curriculum-phase-name">
                      <strong>{phase.title||t('unnamed')}</strong>
                      <small>{[phase.year,phase.term].filter(Boolean).join(' · ')}</small>
                    </div>
                    {phase.ended&&<span className="curriculum-status">{t('ended')}</span>}
                    <button type="button" className="quiet curriculum-edit-toggle" ref={editing?editToggle:undefined}
                      aria-expanded={editing} aria-controls={editorId} aria-label={editing?tr('common:关闭'):t('editPhase',{name:phase.title||t('unnamed')})}
                      onClick={()=>setEditingPhase(editing?undefined:phase.id)}>
                      {editing?<X size={16} aria-hidden="true"/>:<Pencil size={15} aria-hidden="true"/>}
                    </button>
                  </div>
                  <div className="curriculum-edit-shell" id={editorId} data-open={editing||undefined} inert={!editing} aria-hidden={!editing}
                    onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();editToggle.current?.focus();setEditingPhase(undefined);}}}>
                    <div className="curriculum-edit-clip">
                      <div className="curriculum-phase-editor">
                        <div className="curriculum-phase-fields">
                          <label>{t('phase')}<input ref={editing?editTitle:undefined} value={phase.title} maxLength={80} onChange={e=>change({title:e.target.value})}/></label>
                          <label>{t('year')}<input value={phase.year} maxLength={40} onChange={e=>change({year:e.target.value})}/></label>
                          <label>{t('term')}<input value={phase.term} maxLength={40} onChange={e=>change({term:e.target.value})}/></label>
                        </div>
                        <div className="curriculum-phase-actions">
                          <button type="button" className="quiet curriculum-icon" disabled={index===0} aria-label={t('up')} onClick={()=>move(-1)}><ArrowUp size={16}/></button>
                          <button type="button" className="quiet curriculum-icon" disabled={index===draft.phases.length-1} aria-label={t('down')} onClick={()=>move(1)}><ArrowDown size={16}/></button>
                          {!current&&<button type="button" className="secondary" onClick={()=>setDraft(old=>({
                            ...old,current:phase.id,phases:old.phases.map(p=>p.id===phase.id?{...p,ended:false}:p),
                          }))}>{t('makeCurrent')}</button>}
                          <button type="button" className="quiet" onClick={()=>change({ended:!phase.ended})}>{t(phase.ended?'restore':'end')}</button>
                        </div>
                      </div>
                    </div>
                  </div>
                </li>;
              })}
            </ol>
          </fieldset>
        </div>
        <fieldset className="curriculum-fieldset curriculum-rules" disabled={busy}>
          <label>{t('regime')}<select value={draft.regime} onChange={e=>setDraft(old=>({...old,regime:e.target.value as ExamRegime}))}>
            {examRegimes.map(regime=><option key={regime} value={regime}>{t(regime)}</option>)}
          </select></label>
          {['cumulative','mixed'].includes(draft.regime) && <fieldset className="curriculum-fieldset curriculum-check-list">
            <legend>{t('defaultPrior')}</legend>
            {draft.phases.filter(p=>p.id!==draft.current).map(p=><label key={p.id}>
              <input type="checkbox" checked={draft.defaultPhaseIds?.includes(p.id)??false} onChange={e=>{
                const selected=e.target.checked;
                setDraft(old=>({...old,defaultPhaseIds:selected?[...old.defaultPhaseIds??[],p.id]:
                  old.defaultPhaseIds?.filter(id=>id!==p.id)}));
              }}/>{p.year} · {p.term} · {p.title}
            </label>)}
          </fieldset>}
          <div className="curriculum-limits">
            <label>{t('seconds')}<input type="number" min={0} max={600} value={draft.prerequisite.seconds} onChange={e=>{
              const seconds=Math.max(0,Math.min(600,Number(e.target.value)));
              setDraft(old=>({...old,prerequisite:{...old.prerequisite,seconds}}));
            }}/></label>
            <label>{t('limit')}<input type="number" min={0} max={5} value={draft.prerequisite.questions} onChange={e=>{
              const questions=Math.max(0,Math.min(5,Math.floor(Number(e.target.value))));
              setDraft(old=>({...old,prerequisite:{...old.prerequisite,questions}}));
            }}/></label>
          </div>
        </fieldset>
      </div>}
      {intent==='keep' && <fieldset className="curriculum-fieldset curriculum-ledger" disabled={busy}>
        <legend>{t('keepSome')}</legend>
        <label>{t('linkExam')}<select value={examId} onChange={e=>{setExamId(e.target.value);setExceptionIds([]);}}>
          <option value="">—</option>
          {data.exams.filter(e=>e.subject===subject&&!e.result&&e.scheduleStatus!=='cancelled').map(e=>
            <option key={e.id} value={e.id}>{e.title} · {e.date}</option>)}
        </select></label>
        {!!examId && nodes.filter(n=>!proposed.node(n).allowed).map(n=><label key={n.id}>
          <input type="checkbox" checked={exceptionIds.includes(n.id)} onChange={e=>setExceptionIds(old=>e.target.checked?[...old,n.id]:old.filter(id=>id!==n.id))}/>
          {n.title}
        </label>)}
      </fieldset>}
      {view==='packs' && <fieldset className="curriculum-fieldset curriculum-ledger" disabled={busy}>
        <legend>{tr('library:学习包')}</legend>
        {!!packs.length && <div className="curriculum-controls">
          <button type="button" className="quiet" onClick={()=>setSelectedPacks(packs.map(p=>p.id))}>{t('select')}</button>
          <select aria-label={t('phase')} value={packPhase} onChange={e=>setPackPhase(e.target.value)}>
            <option value="">{t('unassigned')}</option>
            {draft.phases.map(p=><option key={p.id} value={p.id}>{p.year} · {p.term} · {p.title}</option>)}
          </select>
          <button type="button" className="secondary" disabled={!selectedPacks.length} onClick={()=>setDraft(old=>({
            ...old,packs:{...old.packs,...Object.fromEntries(selectedPacks.map(id=>[id,packPhase]))},
          }))}>{t('batch')}</button>
        </div>}
        {packs.map(pack=>{
          const placement=data.jobs?.find(j=>j.kind==='pack-curriculum'&&j.packId===pack.id&&j.subject===subject);
          return <div key={pack.id} className="curriculum-line">
            <label><input type="checkbox" checked={selectedPacks.includes(pack.id)} onChange={e=>setSelectedPacks(old=>
              e.target.checked?[...old,pack.id]:old.filter(id=>id!==pack.id))}/>{pack.title}</label>
            <select aria-label={pack.title+' '+t('phase')} value={draft.packs[pack.id]??placement?.phaseId??''} onChange={e=>{
              const phase=e.target.value;
              setDraft(old=>({...old,packs:{...old.packs,[pack.id]:phase}}));
            }}><option value="">{t('unassigned')}</option>{draft.phases.map(p=><option value={p.id} key={p.id}>{p.title}</option>)}</select>
            <small>{t('summary',{count:nodes.filter(n=>pack.nodeIds?.includes(n.id)&&proposed.node(n).allowed).length})}</small>
            {placement?.examId && <small>{t('linkExam')} · {data.exams.find(e=>e.id===placement.examId)?.title??'—'}</small>}
          </div>;
        })}
      </fieldset>}
      {view==='topics' && <fieldset className="curriculum-fieldset curriculum-ledger" disabled={busy}>
        <legend>{t('topics')}</legend>
        <div className="curriculum-controls">
          <select aria-label={t('chapter')} value={chapter} onChange={e=>{setChapter(e.target.value);setChecked([]);}}>
            <option value="">{t('chapter')}</option>{[...new Set(nodes.map(n=>n.chapter).filter(Boolean))].map(name=><option key={name}>{name}</option>)}
          </select>
          <select aria-label={tr('library:学习包')} value={packFilter} onChange={e=>{setPackFilter(e.target.value);setChecked([]);}}>
            <option value="">{tr('library:学习包')}</option>{packs.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
          <label><input type="checkbox" checked={history} onChange={e=>{setHistory(e.target.checked);setChecked([]);}}/>{t('history')}</label>
        </div>
        <div className="curriculum-selection-bar">
          <label><input type="checkbox" checked={allTopicsSelected} disabled={!filtered.length}
            ref={el=>{if(el)el.indeterminate=selectedCount>0&&!allTopicsSelected;}}
            onChange={e=>setChecked(e.target.checked?filtered.map(n=>n.id):[])}/>{t('selectFiltered')}</label>
          <span role="status">{t('selectedTopics',{count:selectedCount,total:filtered.length})}</span>
          {!!selectedCount&&<button type="button" className="quiet" onClick={()=>setChecked([])}>{t('clearTopics')}</button>}
          <div className="curriculum-selection-actions">
            <select aria-label={t('status')} value={bulk} disabled={!selectedCount} onChange={e=>setBulk(e.target.value as Lifecycle)}>
              {lifecycleStates.map(s=><option key={s} value={s}>{t(s)}</option>)}
            </select>
            <button type="button" className="secondary" disabled={!selectedCount} onClick={()=>modifyNodes(selectedIds,{lifecycle:bulk})}>
              {t('batch')}
            </button>
          </div>
        </div>
        {filtered.map(n=><div key={n.id} className="curriculum-line">
          <label><input type="checkbox" checked={selectedTopics.has(n.id)} onChange={e=>setChecked(old=>
            e.target.checked?[...old,n.id]:old.filter(id=>id!==n.id))}/>{n.title}</label>
          <select aria-label={n.title+' '+t('phase')} value={draft.nodes[n.id]?.phaseId??''} onChange={e=>modifyNodes([n.id],{phaseId:e.target.value||undefined})}>
            <option value="">{t('inherited')}</option>{draft.phases.map(p=><option value={p.id} key={p.id}>{p.title}</option>)}
          </select>
          <select aria-label={n.title+' '+t('status')} value={draft.nodes[n.id]?.lifecycle??''} onChange={e=>modifyNodes([n.id],{lifecycle:(e.target.value||undefined) as Lifecycle|undefined})}>
            <option value="">{t('inherited')} · {t(proposed.state(n).lifecycle)}</option>
            {lifecycleStates.map(s=><option key={s} value={s}>{t(s)}</option>)}
          </select>
          <span>{t(proposed.node(n).allowed?'eligible':'inactive')}</span>
          {history && <button type="button" className="quiet" onClick={()=>{
            const items=buildQueue(data,{scope:[n.id],practice:true,limit:5,eligibility:{mode:'history'}});
            if(items.length)start(items,'review',n.title,undefined,'history');
            else setError(t('noQuestions'));
          }}>{t('learnHistory')}</button>}
        </div>)}
      </fieldset>}
    </div>
    {dirty && <section className="curriculum-preview">
      <h3>{t('preview')}</h3>
      {differences.length>0 && <ul>{differences.map(n=><li key={n.id}>{n.title} · {
        t(proposed.node(n).allowed?'eligible':proposed.state(n).lifecycle==='active'?'inactive':proposed.state(n).lifecycle)
      }</li>)}</ul>}
      <p>{t('unassignedCount',{count:nodes.filter(n=>!proposed.state(n).phaseId).length})}</p>
      {!!exceptionIds.length && <p>{t('linkExam')} · {data.exams.find(e=>e.id===examId)?.title} · {nodes.filter(n=>exceptionIds.includes(n.id)).map(n=>n.title).join(' · ')}</p>}
      <button type="button" className="primary" disabled={busy} onClick={()=>void save()}>{t('apply')}</button>
    </section>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
