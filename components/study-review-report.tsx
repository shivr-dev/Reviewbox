'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, ChevronDown, GraduationCap, ListChecks } from 'lucide-react';
import i18n, { tr } from '@/lib/i18n';
import type { studyAgenda } from '@/lib/study-orchestrator';

type Agenda = ReturnType<typeof studyAgenda>;

export default function StudyReviewReport({agenda,checkpoint,busy,onBack,onContinue,onScores}:{
  agenda:Agenda;checkpoint:boolean;busy:boolean;onBack:()=>void;onContinue:()=>void;onScores:()=>void;
}) {
  const {insights,checkpoint:stage}=agenda;
  const next=agenda.actions.find(action=>action.kind!=='report');
  const [evidenceOpen,setEvidenceOpen]=useState(false);
  const heading=useRef<HTMLHeadingElement>(null);
  const number=new Intl.NumberFormat(i18n.resolvedLanguage);
  const score=new Intl.NumberFormat(i18n.resolvedLanguage,{minimumFractionDigits:2,maximumFractionDigits:2});
  const percent=new Intl.NumberFormat(i18n.resolvedLanguage,{style:'percent',maximumFractionDigits:0});

  useLayoutEffect(()=>{
    heading.current?.focus({preventScroll:true});
    window.scrollTo({top:0,behavior:'instant'});
  },[]);

  const weekActivity=tr('planner:report.activity',{days:number.format(insights.days),count:number.format(insights.weekCount)});
  const trend=insights.change===null?tr('planner:记录足够后再比较趋势')
    : tr('planner:report.trend',{change:new Intl.NumberFormat(i18n.resolvedLanguage,{signDisplay:'exceptZero',maximumFractionDigits:0}).format(insights.change*100)});
  return <section className="rb-study-report" aria-labelledby="study-report-title">
    <button className="quiet rb-study-report-back" type="button" disabled={busy} onClick={onBack}>
      <ArrowLeft size={17} aria-hidden="true"/>{tr('planner:返回学习计划')}
    </button>
    <header className="rb-study-report-heading">
      <h1 id="study-report-title" ref={heading} tabIndex={-1}>
        {tr(checkpoint?'planner:report.checkpoint':'planner:学习回顾')}
      </h1>
      <p>{checkpoint
        ? tr('planner:report.completed',{blocks:number.format(stage.blocks.length),count:number.format(stage.events.length)})
        : weekActivity}</p>
    </header>
    <div className="rb-study-report-grid">
      <section className="rb-study-report-next" aria-labelledby="report-next-title">
        <span>{tr(next?'planner:接下来的安排':'planner:下一步的学习方法')}</span>
        <h2 id="report-next-title">{next?.title??tr('planner:report.method')}</h2>
        <p>{next?.reason??insights.method}</p>
        {next&&<p className="rb-study-report-method">{insights.method}</p>}
        <button className="primary" type="button" disabled={busy} onClick={onContinue}>
          {tr('planner:继续下一步')}<ArrowRight size={18} aria-hidden="true"/>
        </button>
      </section>
      <dl className="rb-study-report-metrics" aria-label={tr('planner:report.metrics')}>
        <Metric icon={<ListChecks size={18}/>} name={tr('planner:近七天作答表现')}
          value={insights.accuracy===null?tr('planner:积累中'):percent.format(insights.accuracy)}
          pending={insights.accuracy===null} note={checkpoint?weekActivity+' · '+trend:trend}/>
        <Metric icon={<GraduationCap size={19}/>} name={tr('planner:真实考试 GPA')}
          value={insights.gpa.value===null
            ? <button className="quiet rb-study-report-score-link" type="button" disabled={busy} onClick={onScores}>
              {tr('planner:待录入成绩')}<ArrowUpRight size={14} aria-hidden="true"/>
            </button>
            : <>{score.format(insights.gpa.value)} <small>/ {number.format(insights.gpa.config.scale)}</small></>}
          pending={insights.gpa.value===null}
          note={tr('planner:report.exams',{count:number.format(insights.gpa.rows.length)})}/>
        <Metric icon={<CalendarDays size={17}/>} name={tr('planner:每周学习 GPA')}
          value={insights.weekly.value===null
            ? tr('planner:证据积累中'):<>{score.format(insights.weekly.value)} <small>/ {score.format(4)}</small></>}
          pending={insights.weekly.value===null}
          note={insights.weekly.period.startDate+' — '+insights.weekly.period.endDate}/>
      </dl>
    </div>
    {checkpoint&&stage.weak.length>0&&<section className="rb-study-report-weak">
      <h2>{tr('planner:接下来先巩固这些能力')}</h2>
      <ul>{stage.weak.map(item=><li key={item.key}>
        <span>{item.title}</span><span>{tr('planner:report.recheck',{count:number.format(item.count)})}</span>
      </li>)}</ul>
    </section>}
    <div className="rb-study-report-evidence">
      <button type="button" className="quiet" aria-expanded={evidenceOpen} aria-controls="study-report-evidence"
        onClick={()=>setEvidenceOpen(value=>!value)}>
        {tr('planner:为什么这样建议')}<ChevronDown size={16} aria-hidden="true"/>
      </button>
      <div id="study-report-evidence" className="rb-study-report-evidence-panel" data-open={evidenceOpen} inert={!evidenceOpen}>
        <div>
          {checkpoint&&stage.weak.length===0&&stage.events.length>0&&
            <p>{tr('planner:暂未发现集中反复出错的能力，接下来通过间隔验证检查保留情况。')}</p>}
          <p>{insights.weekly.reason}</p>
          <div className="rb-study-report-sources">
            <a href={insights.methodSources[0]} target="_blank" rel="noreferrer">{tr('planner:检索练习研究')}<ArrowUpRight size={14} aria-hidden="true"/></a>
            <a href={insights.methodSources[1]} target="_blank" rel="noreferrer">{tr('planner:个体复习排程研究')}<ArrowUpRight size={14} aria-hidden="true"/></a>
          </div>
        </div>
      </div>
    </div>
  </section>;
}

function Metric({icon,name,value,pending,note}:{icon:ReactNode;name:string;value:ReactNode;pending:boolean;note:string}) {
  return <div className="rb-study-report-metric">
    <span className="rb-study-report-icon" aria-hidden="true">{icon}</span>
    <dt>{name}</dt>
    <dd className="rb-study-report-value" data-pending={pending}>{value}</dd>
    <dd className="rb-study-report-note">{note}</dd>
  </div>;
}
