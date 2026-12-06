'use client';

import {ArrowRight, CalendarDays, Clock3, Target} from 'lucide-react';
import {useTranslation} from 'react-i18next';
import {tr, formatDate, formatNumber} from '@/lib/i18n';
import {eligibleExamNodes} from '@/lib/learning-eligibility';
import {localDay} from '@/lib/model';
import {subjectLabel} from '@/lib/presentation';
import {buildLastLook, planExamSprint, sprintJobs, sprintSummary, upcomingSchoolExams} from '@/lib/exam-sprint';
import {delayedSprintId, sprintRetentionQuestions} from '@/lib/sprint-evidence';
import {completedExams, pendingExamScores, validResult} from '@/lib/exam-outcomes';
import {studyAgenda, type StudyAction} from '@/lib/study-orchestrator';
import {presentHomeAction} from '@/lib/presentation';
import {useReview} from './review-context';
import HomeView from './home-view';

const t=(key:string,values?:Record<string,unknown>)=>tr('dashboard:sprint.'+key,values);
export default function ExamHome({planned, onLaunch, blocked = false}: {
  planned?: ReturnType<typeof studyAgenda>; onLaunch?: (action: StudyAction) => void; blocked?: boolean;
} = {}) {
  useTranslation();
  const {data,navigate}=useReview();
  const [exam]=upcomingSchoolExams(data);
  const sprints=sprintJobs(data);
  const active=sprints.find(s=>s.status!=='complete');
  const pending=pendingExamScores(data)[0];
  const recent=completedExams(data).find(e=>validResult(e.result));
  const today=localDay();
  const minutes=data.settings.sprintPreferences?.minutes??30;
  const goal=data.settings.sprintPreferences?.goal??'review';
  const agenda=planned??studyAgenda(data);
  const next=presentHomeAction(agenda.primary,data);
  const days=exam?Math.round((Date.parse(exam.date)-Date.parse(today))/86400000):0;
  const examFirst=data.settings.learningProfile?.usage==='exam';
  const inTimedAssessment=agenda.decisionTrace.candidates[0]?.constraint==='active-timed-assessment';
  const keepCurrent=inTimedAssessment ||
    (agenda.primary.kind==='resume' && !active && (!exam || days>(examFirst?7:1)));
  const topics=exam?eligibleExamNodes(data,exam):[];
  const scope=topics.slice(0,3).map(n=>n.title).join(' · ');
  const activeForExam=active?.examId===exam?.id ? active : undefined;
  const lookNow=!!exam && days===0 && (!active || !!activeForExam) &&
    buildLastLook(data,activeForExam?.scope??topics.map(n=>n.id),5,Date.now(),exam).length>0;
  const covered=new Set(sprints.filter(s=>s.examId===exam?.id).flatMap(s=>sprintSummary(data,s).nodeIds));
  const plan=exam&&!active?planExamSprint(data,exam,minutes,goal):null;
  const practice=plan?.phases.find(p=>p.kind!=='recall');
  const focusId=practice&&data.questions.find(q=>q.id===practice.ids[0])?.nodeId;
  const focus=data.nodes.find(n=>n.id===focusId)?.title;
  const nextDay=sprints.find(s=>s.status==='complete' && s.endedAt &&
    Date.now()-Date.parse(s.endedAt)<7*86_400_000 &&
    !data.jobs?.some(job=>job.id==='assessment:'+delayedSprintId(s)&&job.status==='complete') &&
    sprintRetentionQuestions(data,s).length);
  return <>
    {exam||active?<section className="exam-home learning-frame">
      <div className="exam-home-main">
        <div className="exam-home-kicker"><CalendarDays size={16}/>{t(active?'resumeTitle':'upNext')}</div>
        <h1>{active?.examTitle??exam?.title}</h1>
        <p className="exam-home-meta">{subjectLabel(active?.subject??exam?.subject??'all')}
          {exam&&(!active||active.examId===exam.id)&&<> · {formatDate(exam.date+'T12:00:00')} · {t(days===0?'today':days===1?'tomorrow':'countdown',{count:days})}</>}
        </p>
        {exam&&(!active||active.examId===exam.id)&&<dl className="exam-home-detail">
          <div><dt>{t('target')}</dt><dd>{formatNumber(exam.target)}%</dd></div>
          <div><dt>{t('scope')}</dt><dd>{scope||t(exam.scope.length?'scopeMissing':'wholeSubject')}{topics.length>3&&<small> +{topics.length-3}</small>}</dd></div>
          <div><dt>{t('coverage')}</dt><dd>{t('coveredTopics',{count:topics.filter(n=>covered.has(n.id)).length,total:topics.length})}</dd></div>
          {focus&&<div><dt>{t('focus')}</dt><dd>{focus}</dd></div>}
        </dl>}
        <div className="learning-actions">
          {keepCurrent?<button className="primary" disabled={blocked} onClick={()=>onLaunch?onLaunch(next):navigate('plan','all','launch:'+next.id)}>{next.label}<ArrowRight size={17}/></button>:
          <button className="primary" onClick={()=>navigate('sprint',active?.id??exam?.id,lookNow?'last-look:5':undefined)}>
            {t(lookNow?'lastLook':active?'resume':'prepare')}<ArrowRight size={17}/>
          </button>}
          {(keepCurrent||lookNow)&&<button className="quiet" onClick={()=>navigate('sprint',active?.id??exam?.id)}>{t(active?'resume':'title')}</button>}
          {!active&&!keepCurrent&&!lookNow&&<button className="quiet" onClick={()=>navigate('results','all','schedule')}>{t('schedule')}</button>}
        </div>
      </div>
      <div className="exam-home-aside">
        <Clock3 size={19}/><h2>{t('todayStudy')}</h2>
        <strong>{next.title}</strong><p>{next.reason}</p>
        {next.minutes>0&&<small>{t('minutes',{minutes:next.minutes})}</small>}
        <button className="quiet" onClick={()=>{
          const schedule=document.getElementById('today-schedule');
          if(schedule) schedule.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
          else navigate('plan');
        }}>{t('plan')}<ArrowRight size={15}/></button>
      </div>
    </section>:<HomeView direct planned={agenda} onLaunch={onLaunch} blocked={blocked}/>}
    {nextDay&&!inTimedAssessment&&<section className="exam-home-followup learning-frame">
      <Clock3 size={18}/><div><h2>{t('evaluation.delayed')}</h2><p>{nextDay.examTitle}</p></div>
      <button className="quiet" onClick={()=>navigate('sprint',nextDay.id,'retention')}>
        {t('start')}<ArrowRight size={16}/>
      </button>
    </section>}
    {(pending||recent)&&<section className="exam-home-followup learning-frame">
      <Target size={18}/><div><h2>{t('followUp')}</h2><p>{pending?.title??recent!.title} · {t(pending?'scorePending':'scoreSaved')}</p></div>
      <button className="quiet" onClick={()=>navigate('results','all',(pending?'score:':'report:')+(pending?.id??recent!.id))}>
        {t(pending?'enterScore':'report')}<ArrowRight size={16}/>
      </button>
    </section>}
  </>;
}
