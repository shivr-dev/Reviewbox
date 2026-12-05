'use client';
import {formatDate,formatNumber,tr} from '@/lib/i18n';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, Clock3, FileText, Pause, Upload } from 'lucide-react';
import { useReview } from './review-context';
import { newPaper, preparePaper } from '@/lib/exam-client';
import {
  EXAM_FORMAT,
  allSlots,
  examStages,
  paperReady,
  createRun,
  type ExamPaper,
  type ExamKind,
  type ExamRun,
} from '@/lib/exam-model';
import { put, currentNamespace } from '@/lib/store';
import ExamImportPanel from './exam-import-panel';
import ExamRunCleanup from './exam-run-cleanup';
import { createMapRun } from '@/lib/map-model';
import { Choice } from './shared';

const examKinds = ['SAT','ACT','TOEFL','MAP','DET'] as const;
type HubView = 'papers'|'import'|'history'|'generate';
const examName = (exam:ExamKind) => exam==='DET'?'Duolingo':exam;
const t = (key:string,values?:Record<string,unknown>)=>tr('results:simulationDesk.'+key,values);
export function FullExamHub({
  initialExam = 'SAT',
  initialMapSection = 'Reading',
  initialGrade = 8,
}: {
  initialExam?: ExamKind;
  initialMapSection?: 'Reading' | 'Language Usage';
  initialGrade?: number;
} = {}) {
  const { data, refresh, navigate, notify, aiReady, sync } = useReview();
  const [exam, setExam] = useState<ExamKind>(initialExam),
    [writing, setWriting] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [allowGeneration, setAllowGeneration] = useState(false),
    [live, setLive] = useState<ExamPaper | null>(null);
  const [view,setView]=useState<HubView>('papers');
  const [paperId,setPaperId]=useState<string>();
  const [importMounted,setImportMounted]=useState(false);
  const [importBusy,setImportBusy]=useState(false);
  const [mapSection, setMapSection] = useState<'Reading' | 'Language Usage'>(
      initialMapSection,
    ),
    [grade, setGrade] = useState(initialGrade),
    [mapPractice, setMapPractice] = useState(false);
  const stop = useRef(false),
    lock = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const bindPanel = useCallback((element: HTMLElement | null) => {
    panel.current = element;
  }, []);
  const previousPanel = useRef<string>(null);
  const panelKey = [view, exam, exam === 'MAP' ? mapSection + grade : writing, paperId].join('/');
  useLayoutEffect(() => {
    const previous = previousPanel.current;
    previousPanel.current = panelKey;
    if (!previous || previous === panelKey ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const transition = panel.current?.animate([
      { opacity: .4, translate: '0 6px' },
      { opacity: 1, translate: '0 0' },
    ], { duration: 240, easing: 'cubic-bezier(.22,.72,.25,1)' });
    return () => transition?.cancel();
  }, [panelKey]);
  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );
  const papers = (data.jobs ?? [])
    .filter(
      (j): j is ExamPaper =>
        j.kind === 'exam-paper' && j.format === EXAM_FORMAT,
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const matching = papers.filter(
    (p) =>
      p.exam === exam &&
      (exam !== 'ACT' || p.options.writing === writing) &&
      (exam !== 'MAP' ||
        (p.options.mapSection === mapSection && p.options.grade === grade)),
  );
  const otherPapers = papers.filter(paper=>paper.exam===exam&&!matching.includes(paper));
  const selected=matching.find(p=>p.id===paperId);
  const shown=(live?.id===paperId&&(busy||!selected)?live:undefined)
    ??selected??matching.find(p=>paperReady(p,data.questions))??matching[0];
  const readyPaper = !!shown && paperReady(shown, data.questions);
  const stages = shown
    ? examStages(shown.exam, shown.options)
    : examStages(exam, { writing, mapSection, grade });
  const runs=(data.jobs??[]).filter((job):job is ExamRun=>job.kind==='exam-run');
  const attempts=runs.filter(run=>run.paperId===shown?.id);
  const resumable=attempts.some(run=>run.status!=='complete'&&(exam!=='MAP'||run.map?.practice===mapPractice));
  const visibleRuns=runs.filter(run=>run.exam===exam&&papers.some(p=>p.id===run.paperId))
    .sort((a,b)=>(b.completedAt??b.startedAt).localeCompare(a.completedAt??a.startedAt));
  const viewTabs:HubView[]=exam==='TOEFL'?['papers','import','history']:['papers','import','history','generate'];
  const blocked=busy||importBusy;
  const minutes=stages.reduce((total,stage)=>total+stage.seconds,0)/60;
  const rest=stages.reduce((total,stage)=>total+stage.breakAfter,0);

  function open(next:HubView){
    if(next==='import')setImportMounted(true);
    setView(next);
  }
  function clearPaper(){
    setPaperId(undefined);
    setLive(null);
  }
  function selectPaper(p:ExamPaper){
    setExam(p.exam);
    setWriting(p.options.writing);
    if(p.exam==='MAP'){
      setMapSection(p.options.mapSection??'Reading');
      setGrade(p.options.grade??8);
    }
    setPaperId(p.id);
    setLive(p);
    setView('papers');
  }
  async function prepare(p?: ExamPaper) {
    if (lock.current || !allowGeneration || exam === 'TOEFL') return;
    const origin = currentNamespace();
    lock.current = true;
    setBusy(true);
    stop.current = false;
    try {
      const paper =
        p ??
        (await newPaper(
          exam,
          exam === 'MAP'
            ? { writing: false, mapSection, grade, count: 43, poolSize: 65 }
            : { writing },
          origin,
        ));
      if (currentNamespace() !== origin) return;
      setLive(paper);
      setPaperId(paper.id);
      setMessage('');
      setView('papers');
      await refresh();
      const next = await preparePaper(
        paper,
        (v, s) => {
          setLive(v);
          setMessage(s);
        },
        stop,
        origin,
      );
      if (currentNamespace() !== origin) return;
      setLive(next);
      await refresh();
    } catch (e) {
      notify(e instanceof Error ? e.message : '准备未完成');
      await refresh();
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  async function enter(p: ExamPaper) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    const ns = currentNamespace();
    try {
      if (!paperReady(p, data.questions))
        throw new Error('本地试题尚未齐全，请先同步或继续准备');
      const active = data.jobs?.find(
        (j) =>
          j.kind === 'exam-run' &&
          j.paperId === p.id &&
          j.status !== 'complete' &&
          (p.exam !== 'MAP' || j.map?.practice === mapPractice),
      );
      const run =
        active ??
        (p.exam === 'MAP'
          ? createMapRun(p, data.questions, mapPractice)
          : createRun(p));
      await put('job', run, run.id, false, ns);
      if (ns !== currentNamespace()) return;
      await refresh();
      if (ns === currentNamespace()) navigate('exam', run.id);
    } catch (e) {
      notify(e instanceof Error ? e.message : '无法开始');
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  return (
    <section className="full-exam-hub exam-workspace" aria-label={tr('results:英语专项模拟')}>
      <header className="exam-workspace-heading">
        <h2>{tr('results:英语专项模拟')}</h2>
      </header>
      <div className="exam-workspace-controls">
        <div className="exam-workspace-kinds" role="group" aria-label={t('examType')}>
          {examKinds.map(kind=><button key={kind} type="button" className="quiet" aria-pressed={exam===kind}
            disabled={blocked} onClick={()=>{
              if(kind===exam)return;
              setExam(kind);clearPaper();
              if(kind==='TOEFL'&&view==='generate')setView('papers');
            }}>{examName(kind)}</button>)}
        </div>
        <nav className="exam-workspace-nav" aria-label={t('navigation')}>
          {viewTabs.map(tab=><button key={tab} type="button" className="quiet" disabled={blocked}
            aria-current={view===tab?'page':undefined} onClick={()=>open(tab)}>{t(tab)}</button>)}
        </nav>
      </div>

      {view==='papers'&&<div ref={bindPanel} className="exam-workspace-columns">
        <section className="exam-workspace-shelf" aria-label={t('papers')}>
          {exam==='MAP'&&<div className="exam-workspace-options">
            <div className="exam-workspace-map" role="group" aria-label={tr('results:MAP 科目')}>
              {(['Reading','Language Usage'] as const).map(item=><button type="button" className="quiet" key={item}
                aria-pressed={item===mapSection} disabled={blocked} onClick={()=>{
                  if(item!==mapSection){setMapSection(item);clearPaper();}
                }}>{item}</button>)}
            </div>
            <div className="exam-workspace-map-settings" inert={blocked}>
              <span>Grade</span>
              <Choice value={String(grade)} label="Grade" options={Array.from({length:11},(_,i)=>({value:String(i+2),label:String(i+2)}))}
                onChange={value=>{setGrade(Number(value));clearPaper();}}/>
              <span>{tr('results:模式')}</span>
              <Choice value={mapPractice?'practice':'test'} label={tr('results:模式')} onChange={value=>setMapPractice(value==='practice')}
                options={[{value:'test',label:tr('results:自适应测试 · 结束后解析')},{value:'practice',label:tr('results:专项练习 · 逐题解析')}]} />
            </div>
          </div>}
          {exam==='ACT'&&<label className="exam-workspace-writing">
            <input type="checkbox" checked={writing} disabled={blocked} onChange={event=>{setWriting(event.target.checked);clearPaper();}}/>
            {tr('results:Writing · 1 篇')}
          </label>}
          {matching.length>0&&<ul className="exam-workspace-papers">
            {matching.map(paper=>{
              const ready=paperReady(paper,data.questions);
              return <li key={paper.id}><button type="button" className="quiet" aria-pressed={shown?.id===paper.id}
                disabled={blocked} onClick={()=>{if(paper.id!==shown?.id)selectPaper(paper);}}>
                <FileText size={18} aria-hidden="true"/>
                <span><strong>{paper.title??examName(paper.exam)}</strong><time dateTime={paper.createdAt}>{formatDate(paper.createdAt)}</time></span>
                <small data-ready={ready||undefined}>{t(ready?'ready':'incomplete')}</small>
              </button></li>;
            })}
          </ul>}
          {shown ? <div className="exam-workspace-action" aria-live="polite">
            {!readyPaper&&<>
              <div className="exam-workspace-pending">
                <span>{t('incomplete')}</span><strong>{Object.keys(shown.questions).length} / {allSlots(shown).length}</strong>
              </div>
              <progress aria-label={t('progress')} max={allSlots(shown).length} value={Object.keys(shown.questions).length}/>
            </>}
            {busy&&message ? <p>{message}</p> : !readyPaper&&shown.error ? <p role="status">{shown.error}</p> : null}
            <div className="button-row">
              {readyPaper ? <button type="button" className="primary" disabled={blocked} onClick={()=>void enter(shown)}>
                {resumable?t('resume'):tr('results:进入考场')}<ArrowRight size={16} aria-hidden="true"/>
              </button> : attempts.length ? <button type="button" className="secondary" disabled={blocked} onClick={()=>void sync()}>
                {tr('common:同步恢复原试卷')}
              </button> : exam!=='TOEFL'&&allowGeneration&&aiReady ? <button type="button" className="secondary" disabled={blocked}
                onClick={()=>void prepare(shown)}>{tr('common:继续准备这份试卷')}</button> : <button type="button" className="secondary"
                disabled={blocked} onClick={()=>open(exam==='TOEFL'?'import':'generate')}>
                {t(exam==='TOEFL'?'import':'generate')}<ArrowRight size={15} aria-hidden="true"/>
              </button>}
              {busy&&!readyPaper&&<button type="button" className="quiet" onClick={()=>{
                stop.current=true;setMessage(t('pausing'));
              }}><Pause size={15} aria-hidden="true"/>{tr('results:暂停准备')}</button>}
            </div>
          </div> : <div className="exam-workspace-empty">
            <FileText size={23} aria-hidden="true"/>
            <h3>{t('empty')}</h3>
            <button type="button" className="primary" disabled={blocked} onClick={()=>open('import')}>
              <Upload size={16} aria-hidden="true"/>{t('import')}
            </button>
          </div>}
        </section>

        <aside className="exam-workspace-blueprint" aria-label={t('outline')}>
          <header>
            <h3>{examName(exam)}</h3>
            <span>
              <Clock3 size={15} aria-hidden="true"/>
              {exam==='MAP'?tr('common:不设倒计时'):exam==='DET'?tr('results:按任务计时'):t('minutes',{minutes:formatNumber(minutes,{maximumFractionDigits:1})})}
            </span>
          </header>
          <ol>
            {stages.map(stage=><li key={stage.id}>
              <span>{stage.title}</span>
              <strong>{formatNumber(stage.count)} {tr(stage.section==='Writing'&&exam==='ACT'?'results:篇':'results:题')}</strong>
              {stage.seconds>0&&exam!=='DET'&&<small>{t('minutes',{minutes:formatNumber(stage.seconds/60,{maximumFractionDigits:1})})}</small>}
            </li>)}
          </ol>
          {rest>0&&<p>{t('break',{minutes:formatNumber(rest/60,{maximumFractionDigits:1})})}</p>}
          {exam==='MAP'&&<p>{tr('common:按照个人节奏完成；提交后不能返回上一题。')}</p>}
          {exam==='DET'&&<p>{tr('results:完整题型个人模拟，阅读与听力题组共享时间；不换算官方分数。')}</p>}
        </aside>
      </div>}

      {importMounted&&<div ref={view==='import'?bindPanel:undefined} className="exam-workspace-import" hidden={view!=='import'}>
        <ExamImportPanel
          key={exam+'-'+mapSection+'-'+grade} exam={exam} mapSection={mapSection} grade={grade}
          onBusyChange={setImportBusy} onImported={selectPaper}
        />
      </div>}

      {view==='history'&&<div ref={bindPanel} className="exam-workspace-history">
        <section aria-label={t('history')}>
          <div className="exam-workspace-history-head"><h3>{t('history')}</h3><ExamRunCleanup disabled={blocked}/></div>
          {visibleRuns.length ? <ul className="exam-workspace-papers">
            {visibleRuns.map(run=><li key={run.id}><button type="button" className="quiet" disabled={blocked}
              onClick={()=>navigate('exam',run.id)}>
              <FileText size={18} aria-hidden="true"/>
              <span><strong>{papers.find(p=>p.id===run.paperId)?.title??examName(run.exam)}</strong>
                <time dateTime={run.completedAt??run.startedAt}>{formatDate(run.completedAt??run.startedAt)}</time></span>
              <small>{run.status==='complete'?t('viewScore'):t('resume')}<ArrowUpRight size={14} aria-hidden="true"/></small>
            </button></li>)}
          </ul>:<p className="muted">{t('noRuns')}</p>}
        </section>
        {otherPapers.length>0&&<section aria-label={t('otherPapers')}>
          <div className="exam-workspace-history-head"><h3>{t('otherPapers')}</h3></div>
          <ul className="exam-workspace-papers">
            {otherPapers.map(paper=><li key={paper.id}><button type="button" className="quiet" disabled={blocked}
              onClick={()=>selectPaper(paper)}>
              <FileText size={18} aria-hidden="true"/>
              <span><strong>{paper.title??examName(paper.exam)}</strong><time dateTime={paper.createdAt}>{formatDate(paper.createdAt)}</time></span>
              <ArrowUpRight size={14} aria-hidden="true"/>
            </button></li>)}
          </ul>
        </section>}
        <details className="exam-workspace-info">
          <summary>{t('formatNotes')}</summary>
          {exam==='MAP'&&<p>{tr('results:MAP 模拟采用不设倒计时、逐题提交及本地题池自适应选题。新题池默认保存 65 题，实际作答 43 题；较短的导入卷标记为专项练习。Reading 涵盖文学、信息文本与词汇，Language Usage 涵盖写作修订、语法与书写规范。题池未使用官方标定参数，报告不提供 RIT 分数。界面参考 NWEA 公开练习版，内容为私人学习材料。')}</p>}
          {(exam==='SAT'||exam==='ACT')&&<p>{tr('results:保留现行 SAT / ACT 的完整英语部分，使用原创题目。SAT 两模块直接衔接；ACT English 与 Reading 直接衔接，选考 Writing 时写作前休息 5 分钟。这是英语专项编排。SAT 参照 Bluebook 布局，ACT 参照国际 CBT 布局；地区与平台版本可能有差异。成绩显示本卷正确率，不作官方分数换算。SAT 第二模块以本卷正确率 65% 作为模拟分流阈值。')}</p>}
          <p>{tr('results:同一试卷可以重复测试。开始测试会建立新的作答记录，无需重新生成题目。')}</p>
          <p>{tr('results:首次准备整套题目需要数分钟至数十分钟，视模型速度与核验重试而定；可以暂停并续接。正式计时开始后，关闭页面不会暂停考试。')}</p>
          <div className="source-links">
            <a href="https://studentresources.nwea.org/" target="_blank" rel="noreferrer">{tr('results:MAP 官方练习说明')}</a>
            <a href="https://satsuite.collegeboard.org/sat/whats-on-the-test/structure" target="_blank" rel="noreferrer">{tr('results:SAT 结构')}</a>
            <a href="https://www.act.org/content/act/en/products-and-services/the-act/test-preparation/act-exam-sections-and-structure.html" target="_blank" rel="noreferrer">{tr('results:ACT 结构')}</a>
          </div>
        </details>
      </div>}

      {view==='generate'&&exam!=='TOEFL'&&<section ref={bindPanel} className="exam-workspace-generation" aria-label={t('generate')}>
        <h3>{tr('results:试卷生成设置')}</h3>
        <label className="exam-workspace-writing">
          <input type="checkbox" checked={allowGeneration} onChange={event=>setAllowGeneration(event.target.checked)} disabled={blocked}/>
          {tr('results:允许生成新题（使用模型额度）')}
        </label>
        <p>{tr('results:默认关闭。已有试卷可直接复用；只有需要另一套题目时才启用。尚未完成的旧试卷会保留进度。')}</p>
        <div className="button-row">
          <button type="button" className="primary" disabled={!allowGeneration||blocked||!aiReady}
            onClick={()=>void prepare()}>{tr('results:编制一份新试卷')}</button>
          {shown&&!readyPaper&&!attempts.length&&<button type="button" className="secondary" disabled={!allowGeneration||blocked||!aiReady}
            onClick={()=>void prepare(shown)}>{tr('common:继续准备这份试卷')}</button>}
        </div>
      </section>}
    </section>
  );
}
