'use client';

import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Clock3,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pause,
  Play,
  SkipForward,
  Square,
  Target,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { tr, formatDate, formatNumber } from '@/lib/i18n';
import { localDay, type QueueItem } from '@/lib/model';
import { subjectLabel } from '@/lib/presentation';
import { QUESTION_TYPES } from '@/lib/question-tools';
import { currentNamespace, loadData } from '@/lib/store';
import {
  SPRINT_GOALS,
  SPRINT_TIMES,
  LAST_LOOK_TIMES,
  examScope,
  planExamSprint,
  sprintCoverage,
  sprintQuestions,
  sprintJobs,
  sprintPhaseId,
  sprintSummary,
  sprintTimeLeft,
  upcomingSchoolExams,
  type ExamSprint,
  type SprintGoal,
} from '@/lib/exam-sprint';
import {
  startExamSprint,
  updateExamSprint,
  type SprintCommand,
} from '@/lib/exam-sprint-client';
import { scoreAssessment, type AssessmentDraft } from '@/lib/assessment';
import { useReview } from './review-context';
import StudyView from './study-view';
import AssessmentRoom from './assessment-room';
import MathText from './math-text';
import { createLearningEligibility, eligibleExamNodes, subjectCurriculum } from '@/lib/learning-eligibility';
import { curriculumText } from './curriculum-workspace';
import LastLook from './last-look';
import SprintEvidencePanel from './sprint-evidence-panel';
import ExamAlignmentPanel from './exam-alignment-panel';
import {examStrategySuggestion} from '@/lib/exam-strategy-evidence';
import { delayedSprintId, sprintRetentionQuestions } from '@/lib/sprint-evidence';
import { ATTRIBUTE_NAMES } from '@/lib/learning-intelligence';
import GuidedFocusHeader, { type GuidedFocusHeaderRenderer } from './guided-focus-header';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog';

const t = (key: string, values?: Record<string, unknown>) =>
  tr('dashboard:sprint.' + key, values);
const clock = (ms: number) => {
  const seconds = Math.ceil(ms / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
};

export default function ExamSprintView() {
  const { subject, section, data, navigate } = useReview();
  const active = sprintJobs(data).find((s) => s.status !== 'complete');
  const sprint = sprintJobs(data).find((s) => s.id === subject);
  if (sprint && section === 'retention') {
    const questions = sprintRetentionQuestions(data, sprint);
    if (questions.length) {
      const back = () => navigate('sprint', sprint.id);
      return <AssessmentRoom key={delayedSprintId(sprint)} finish={back} savedExit={back}
        renderFocusHeader={props => <GuidedFocusHeader {...props} />}
        session={{id:delayedSprintId(sprint), mode:'test', sprint:true, sprintAssessment:'retention',
          title:t('evaluation.delayed'), items:questions.map(question => ({question, priority:0, reason:t('evaluation.delayed')}))}} />;
    }
  }
  if (section?.startsWith('last-look:')) {
    const exam = upcomingSchoolExams(data).find(e => e.id === subject);
    const source = sprint ?? exam;
    const minutes = LAST_LOOK_TIMES.find(n => section === 'last-look:' + n) ?? 5;
    if (source) return <LastLook key={subject + section} examTitle={sprint?.examTitle ?? exam!.title}
      subject={source.subject} scope={sprint?.scope ?? examScope(data, exam!)}
      initialMinutes={minutes} sprintId={sprint?.id} completed={sprint?.status === 'complete'} exam={exam??data.exams.find(e=>e.id===sprint?.examId)} />;
  }
  if (sprint) return <SprintRoom key={sprint.id} initial={sprint} />;
  if (active) return <SprintRoom key={active.id} initial={active} />;
  if (subject.startsWith('exam-sprint:'))
    return (
      <div className="learning-frame">
        <button className="quiet" onClick={() => navigate('home')}>
          <ArrowLeft size={16} />
          {t('home')}
        </button>
        <p role="status">{t('missing')}</p>
      </div>
    );
  return <SprintSetup key={subject + section} preferred={subject} />;
}

function SprintSetup({ preferred }: { preferred: string }) {
  const { data, navigate, refresh } = useReview();
  useTranslation();
  const exams = upcomingSchoolExams(data);
  const [examId, setExamId] = useState(
    exams.find((e) => e.id === preferred)?.id ?? exams[0]?.id ?? '',
  );
  const exam = exams.find((e) => e.id === examId) ?? exams[0];
  const suggestedGoal = useMemo(() => exam && examStrategySuggestion(data, exam.subject), [data, exam]);
  const [minutes, setMinutes] = useState(
    Math.max(15, data.settings.sprintPreferences?.minutes ?? 30),
  );
  const [goal, setGoal] = useState<SprintGoal>(
    data.settings.sprintPreferences?.goal ?? 'review',
  );
  const [scope, setScope] = useState<string[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const validTime = Number.isInteger(minutes) && minutes >= 15 && minutes <= 180;
  const plan = useMemo(
    () => validTime && exam ? planExamSprint(data, exam, minutes, goal, scope) : null,
    [data, exam, minutes, goal, scope, validTime],
  );
  const today = localDay();
  const scopeNodes = exam ? eligibleExamNodes(data, exam) : [];
  async function submit() {
    if (!exam || !plan || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const ns = currentNamespace();
    try {
      const sprint = await startExamSprint(exam.id, minutes, goal, scope, ns);
      if (ns !== currentNamespace()) return;
      await refresh();
      navigate('sprint', sprint.id);
    } catch (e) {
      setError(
        t(
          e instanceof Error && e.message === 'empty'
            ? 'noQuestions'
            : 'saveError',
        ),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const scopeIds = scope ?? scopeNodes.map(n => n.id);
  const availableQuestions = sprintQuestions(data, scopeIds, Date.now(), {mode:'sprint',exam});
  const questionNodes = new Set(availableQuestions.map(q => q.nodeId));
  const missingTopics = scopeNodes.filter(node => scopeIds.includes(node.id) && !questionNodes.has(node.id));
  const eligibleIds=new Set(availableQuestions.map(q=>q.id));
  const eligibleEvidence=data.events.filter(e=>eligibleIds.has(e.questionId)&&!e.voidedBy&&!e.usedHint&&!e.hintLevel&&
    !e.learningEvidence?.suspect&&!e.learningEvidence?.timedOut&&e.source!=='self');
  const newest=new Map(eligibleEvidence.sort((a,b)=>a.occurredAt.localeCompare(b.occurredAt)).map(e=>[e.nodeId,e]));
  const weakTopics=scopeNodes.filter(n=>scopeIds.includes(n.id)&&newest.has(n.id)&&(newest.get(n.id)?.score??0)<.6);
  const verifiedTopics=scopeNodes.filter(n=>scopeIds.includes(n.id)&&(newest.get(n.id)?.score??0)>=.85&&
    new Set(eligibleEvidence.filter(e=>e.nodeId===n.id&&e.score>=.85).map(e=>e.questionId)).size>=2);
  const days = exam ? Math.round((Date.parse(exam.date) - Date.parse(today)) / 86_400_000) : 0;
  const timing = !days ? 'today' : days === 1 ? 'tomorrow' : 'countdown';
  const stageTotals = (['baseline', 'diagnose', 'practice', 'retest', 'check'] as const).flatMap(kind => {
    const seconds = plan?.phases.filter(p => p.kind === kind).reduce((sum, p) => sum + p.seconds, 0) ?? 0;
    return seconds ? [{ kind, seconds }] : [];
  });
  return (
    <section className="learning-frame sprint-desk">
      <button className="quiet sprint-desk-back" onClick={() => navigate('home')}>
        <ArrowLeft size={17} /> {t('home')}
      </button>
      <header className="sprint-masthead">
        <div>
          <div className="sprint-kicker"><Target size={18} aria-hidden="true" />{t('title')}</div>
          <h1>{exam?.title ?? t('noExamTitle')}</h1>
          {exam ? <p>{subjectLabel(exam.subject)} <span aria-hidden="true">·</span> {formatDate(exam.date + 'T12:00:00')}</p>
            : <p>{t('noExamDetail')}</p>}
        </div>
        {exam && <div className="sprint-deadline">
          <CalendarDays size={18} aria-hidden="true" />
          {t(timing, { count: days })}
        </div>}
      </header>
      {!!scopeIds.length && <section className="check-in-subsection">
        <p>{curriculumText('scopeEvidence',{verified:verifiedTopics.length,total:scopeIds.length})}</p>
        {!!weakTopics.length&&<p>{curriculumText('scopeWeak')} · {weakTopics.map(n=>n.title).join(' · ')}</p>}
      </section>}
      {!exam ? (
        <div className="learning-actions">
          <button className="primary" onClick={() => navigate('results', 'all', 'schedule')}>
            {t('schedule')} <ArrowRight size={17} />
          </button>
          <button className="quiet" onClick={() => navigate('plan')}>{t('plan')}</button>
        </div>
      ) : (
        <>
          <div className="sprint-workbench">
            <form id="sprint-settings" className="sprint-settings" onSubmit={e => { e.preventDefault(); void submit(); }}>
              <label className="sprint-exam-field">
                {t('exam')}
                <select value={exam.id} onChange={e => {
                  setExamId(e.target.value);
                  setScope(undefined);
                  setError('');
                }}>
                  {exams.map(e => <option key={e.id} value={e.id}>{e.title} · {formatDate(e.date + 'T12:00:00')}</option>)}
                </select>
              </label>
              <fieldset className="sprint-fieldset">
                <legend>{t('available')}</legend>
                <div className="sprint-times">
                  {SPRINT_TIMES.map(n => (
                    <button key={n} type="button" aria-pressed={n === minutes} onClick={() => setMinutes(n)}>
                      {formatNumber(n)}
                    </button>
                  ))}
                </div>
                <label className="sprint-custom-time">
                  {t('customTime')}
                  <input type="number" inputMode="numeric" min={15} max={180} value={minutes || ''}
                    onChange={e => setMinutes(Number(e.target.value))} />
                </label>
              </fieldset>
              <fieldset className="sprint-fieldset">
                <legend>{t('goal')}</legend>
                {suggestedGoal && suggestedGoal !== goal && <button type="button" className="quiet"
                  onClick={() => setGoal(suggestedGoal)}>
                  {t('transfer.useStrategy', {strategy:t('goal.'+suggestedGoal)})}
                </button>}
                <div className="sprint-strategies">
                  {SPRINT_GOALS.map(g => <label key={g}>
                    <input type="radio" name="sprint-goal" checked={g === goal} onChange={() => setGoal(g)} />
                    <span><strong>{t('goal.' + g)}</strong><small>{t('strategy.' + g)}</small></span>
                  </label>)}
                </div>
              </fieldset>
              <fieldset className="sprint-fieldset">
                <legend>{t('scope')}</legend>
                <div className="sprint-scope-meta">
                  <p>{t('topics', { count: scopeIds.length })} · {t('questionCount', { count: availableQuestions.length })}</p>
                  {scope && <button className="quiet" type="button" onClick={() => setScope(undefined)}>{t('resetScope')}</button>}
                </div>
                <div className="sprint-scope">
                  {scopeNodes.map(n => <label key={n.id}>
                    <input type="checkbox" checked={scopeIds.includes(n.id)} onChange={e => setScope(
                      e.target.checked ? [...scopeIds, n.id] : scopeIds.filter(id => id !== n.id),
                    )} />{n.title}
                  </label>)}
                </div>
                {!!missingTopics.length && <p className="muted">
                  {t('scopeGap', {topics:missingTopics.map(node => node.title).join(' · ')})}
                </p>}
              </fieldset>
            </form>
            <aside className="sprint-itinerary" aria-labelledby="sprint-itinerary-heading">
              <h2 id="sprint-itinerary-heading">{t('itinerary')}</h2>
              {plan ? (
                <>
                  <div className="sprint-time-display"><span>{formatNumber(minutes)}</span> {t('minuteUnit')}</div>
                  <button className="primary sprint-enter" type="submit" form="sprint-settings" disabled={busy}>
                    {busy ? tr('planner:正在保存') : t('start')} <ArrowRight size={18} />
                  </button>
                  <ol className="sprint-timeline">
                    {stageTotals.map(({kind, seconds}) => <li key={kind}>
                      <span><strong>{t('phase.' + kind)}</strong><small>{t('stage.' + kind)}</small></span>
                      <span>{t('minutes', { minutes: Math.ceil(seconds / 60) })}</span>
                    </li>)}
                    <li>
                      <span><strong>{t('summary')}</strong><small>{t('stage.summary')}</small></span>
                    </li>
                  </ol>
                </>
              ) : <p role="status">{validTime ? t('noQuestions') : t('invalidMinutes')}</p>}
              {error && <p role="alert">{error}</p>}
              {!plan && validTime && <button className="secondary"
                onClick={() => navigate('subjects', exam.subject, 'materials')}>{t('import')}</button>}
              <button className="quiet" onClick={() => navigate('sprint', exam.id, 'last-look:5')}>
                <Clock3 size={16} />{t('lastLook')}
              </button>
            </aside>
          </div>
          <Coverage scope={scopeIds} />
          <ExamAlignmentPanel key={exam.id} exam={exam}
            onUseScope={ids => {
              const selected = scopeNodes.filter(n => ids.includes(n.id)).map(n => n.id);
              if (selected.length) setScope(selected);
            }} />
        </>
      )}
    </section>
  );
}

function Coverage({ scope }: { scope: string[] }) {
  const { data } = useReview();
  const methods = useMemo(() => sprintCoverage(sprintQuestions(data, scope), data.events), [data, scope]);
  const nodes = useMemo(() => new Map(data.nodes.map(n => [n.id, n])), [data.nodes]);
  if (!methods.length) return null;
  const states = ['verified', 'weak', 'practiced', 'unseen'] as const;
  const totals = Object.fromEntries(states.map(status => [status, methods.filter(method => method.status === status).length]));
  const listed = [...methods].sort((a, b) => ['weak', 'unseen', 'practiced', 'verified'].indexOf(a.status) -
    ['weak', 'unseen', 'practiced', 'verified'].indexOf(b.status));
  return (
    <section className="sprint-coverage">
      <header>
        <div><h2>{t('methodCoverage')}</h2><p>{t('coverageBasis')}</p></div>
        <strong>{formatNumber(totals.verified)} <span>/ {formatNumber(methods.length)}</span></strong>
      </header>
      <div className="sprint-coverage-track" aria-hidden="true">
        {states.map(status => totals[status] > 0 && <span key={status} data-status={status} style={{flexGrow: totals[status]}} />)}
      </div>
      <ul className="sprint-coverage-key">
        {states.map(status => <li key={status}><span data-status={status} />{t('coverage.' + status)} <b>{formatNumber(totals[status])}</b></li>)}
      </ul>
      <ul className="sprint-coverage-list" tabIndex={0} aria-label={t('methodCoverage')}>
        {listed.map(({id, question, status}) => {
          const node = nodes.get(question.nodeId);
          const skill = node?.skills.find(s => s.id === question.skillId)?.title;
          const type = QUESTION_TYPES.find(type => type.id === question.type)?.label;
          return <li key={id}>
            <span>{node?.title ?? question.nodeId}<small>{[skill, type && tr('subjects:' + type)].filter(Boolean).join(' · ')}</small></span>
            <span data-status={status}>{t('coverage.' + status)}</span>
          </li>;
        })}
      </ul>
    </section>
  );
}

function SprintRoom({ initial }: { initial: ExamSprint }) {
  const { data, navigate, refresh } = useReview();
  const [sprint, setSprint] = useState(initial);
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [showRecall, setShowRecall] = useState(false);
  const [endConfirm, setEndConfirm] = useState(false);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [reviewSaved, setReviewSaved] = useState<AssessmentDraft>();
  const [immersive, setImmersive] = useState(() => {
    try {
      return localStorage.getItem('review-sprint-immersive') !== '0';
    } catch {
      return true;
    }
  });
  function toggleImmersion() {
    const next = !immersive;
    setImmersive(next);
    try {
      localStorage.setItem('review-sprint-immersive', next ? '1' : '0');
    } catch {}
  }
  const ns = useRef(currentNamespace());
  const owner = useRef('');
  if (!owner.current) owner.current = crypto.randomUUID();
  const ref = useRef(sprint);
  const writing = useRef(Promise.resolve());
  const unmounted = useRef(false);
  const phase = sprint.phases[sprint.phase];
  const exam = data.exams.find(e=>e.id===sprint.examId);
  const managed = !!exam?.scopeRule || !!subjectCurriculum(data,sprint.subject);
  const phaseId = sprintPhaseId(sprint);
  const formalSession = phase?.kind === 'check'
    ? data.jobs?.find(j => j.id === 'assessment:' + phaseId && j.kind === 'assessment')?.session
    : undefined;
  const admission = managed && !formalSession && createLearningEligibility(data, phase?.prerequisite ?
    {mode:'prerequisite',exam,dependentId:phase.prerequisite.dependentId,sessionId:phase.prerequisite.evidenceSessionId} :
    {mode:'sprint', exam});
  const questions = useMemo(
    () => new Map([...data.questions, ...(data.practiceVariants ?? [])].map((q) => [q.id, q])),
    [data.questions, data.practiceVariants],
  );
  const items: QueueItem[] = formalSession?.items ?? (
    phase?.kind === 'recall' ? [] : (phase?.ids ?? [])
  ).flatMap((id) => {
    const question = questions.get(id);
    return question &&
      question.reviewStatus !== 'paused' && (!admission || admission.question(question).allowed) &&
      (!question.expiresAt || Date.parse(question.expiresAt) > Date.now())
      ? [{ question, reason: t('title'), priority: 0,
        intervention: phase?.intervention && phase.investigation
          ? { kind: phase.intervention, attribute: phase.investigation } : undefined }]
      : [];
  });
  const currentSession = {
    id: phaseId,
    title: t('phase.' + phase?.kind),
    items,
    mode: 'review' as const,
  };
  const activeHere =
    sprint.status === 'running' && sprint.timerOwner === owner.current;
  const left = sprintTimeLeft(sprint, now);
  const checkIndex = sprint.phases.findIndex((p) => p.kind === 'check');
  const checkId = checkIndex >= 0 ? sprintPhaseId(sprint, checkIndex) : '';
  const savedCheck = data.jobs?.find(
    (j) => j.id === 'assessment:' + checkId,
  ) as AssessmentDraft | undefined;
  const checkCanGrade =
    sprint.status === 'complete' &&
    savedCheck &&
    savedCheck.status !== 'complete' &&
    Object.values(savedCheck.answers).some((a) => a.trim());

  function command(action: SprintCommand) {
    const phaseAtRequest = ref.current.phase;
    const result = writing.current.then(async () => {
      const next = await updateExamSprint(
        initial.id,
        owner.current,
        action,
        phaseAtRequest,
        ns.current,
      );
      ref.current = next;
      if (!unmounted.current) {
        setSprint(next);
        setNow(Date.now());
      }
      return next;
    });
    writing.current = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  async function act(action: SprintCommand, goHome = false, lookMinutes?: number) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await command(action);
      if (action === 'next') setShowRecall(false);
      if (typeof action === 'object') setBudgetOpen(false);
      if (action !== 'resume') await refresh();
      if (ns.current !== currentNamespace()) return;
      if (lookMinutes) navigate('sprint', sprint.id, 'last-look:' + lookMinutes);
      else if (goHome) navigate('home');
    } catch (e) {
      setError(
        t(
          e instanceof Error && e.message === 'active'
            ? 'otherDevice'
            : 'saveError',
        ),
      );
    } finally {
      setPending(false);
    }
  }
  useEffect(() => {
    unmounted.current = false;
    const tick = window.setInterval(async () => {
      setNow(Date.now());
      if (
        document.hidden ||
        ref.current.status !== 'running' ||
        ref.current.timerOwner !== owner.current
      )
        return;
      if (
        Date.now() - (ref.current.lastTick ?? 0) < 3900 &&
        sprintTimeLeft(ref.current) > 0
      )
        return;
      const next = await command('tick').catch(() => {
        if (!unmounted.current) setError(t('saveError'));
      });
      if (next?.status === 'complete') await refresh();
    }, 500);
    const pause = () => {
      if (
        ref.current.status === 'running' &&
        ref.current.timerOwner === owner.current
      )
        void command('pause').catch(() => {
          if (!unmounted.current) setError(t('saveError'));
        });
    };
    const visibility = () => {
      if (document.hidden) pause();
    };
    window.addEventListener('pagehide', pause);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      unmounted.current = true;
      clearInterval(tick);
      window.removeEventListener('pagehide', pause);
      document.removeEventListener('visibilitychange', visibility);
      pause();
    };
  }, []);

  async function gradeSavedCheck() {
    if (!savedCheck || !checkCanGrade || pending) return;
    setPending(true);
    setError('');
    try {
      const saved = await loadData(ns.current);
      const latest = saved.jobs?.find((j) => j.id === savedCheck.id) as
        | AssessmentDraft
        | undefined;
      if (!latest?.session || latest.status === 'complete') return;
      const remaining = new Map(
        saved.questions
          .filter((q) => q.reviewStatus !== 'paused')
          .map((q) => [q.id, q]),
      );
      const session = {
        ...latest.session,
        sprint: true,
        items: latest.session.items.filter((i) => remaining.has(i.question.id)),
      };
      if (!session.items.length) return;
      const checked = await scoreAssessment(
        session,
        {
          ...latest,
          status: 'grading',
          submittedAt:
            latest.submittedAt ?? sprint.endedAt ?? new Date().toISOString(),
        },
        undefined,
        ns.current,
      );
      await refresh();
      if (checked.status !== 'complete') setReviewSaved(checked);
    } catch {
      setError(t('saveError'));
    } finally {
      setPending(false);
    }
  }

  if (sprint.status !== 'complete') {
    const phaseTitle = phase ? t('phase.' + phase.kind) : t('title');
    const hasQuestions = activeHere && items.length > 0;
    const testing = phase?.kind === 'baseline' || phase?.kind === 'check';
    const canSkip = hasQuestions && !testing;
    const menuItems = (
      <div className="sprint-command-list" onClick={event => {
        if ((event.target as Element).closest('button')) {
          const menu = event.currentTarget.closest('details');
          if (menu) {
            menu.open = false;
            menu.querySelector('summary')?.focus({preventScroll: true});
          }
        }
      }}>
        {canSkip && <button type="button" className="quiet" disabled={pending} onClick={() => void act('next')}>
          <SkipForward size={16} />{t('next')}
        </button>}
        <button type="button" className="quiet" disabled={pending} onClick={() => setBudgetOpen(true)}>
          <Clock3 size={16} />{t('changeBudget')}
        </button>
        <button type="button" className="quiet" onClick={toggleImmersion} aria-pressed={immersive}>
          {immersive ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          {tr(immersive ? 'study:退出沉浸' : 'study:沉浸模式')}
        </button>
        <button type="button" className="quiet" disabled={pending} onClick={() => setEndConfirm(true)}>
          <Square size={15} />{t('end')}
        </button>
      </div>
    );
    const renderFocusHeader: GuidedFocusHeaderRenderer = props => (
      <GuidedFocusHeader {...props} busy={props.busy || pending} context={
        <div className="sprint-focus-context">
          <span title={sprint.examTitle}>{sprint.examTitle}</span>
          <strong title={phase?.investigation ? ATTRIBUTE_NAMES[phase.investigation] : undefined}>
            {phase?.intervention ? t('intervention.'+phase.intervention)
              : phase?.investigation ? t('evaluation.investigate', {attribute:ATTRIBUTE_NAMES[phase.investigation]}) : phaseTitle}
          </strong>
        </div>
      }>
        <span className="sprint-focus-clock" role="timer" aria-label={t('remaining')}>
          <Clock3 size={16} aria-hidden="true" /><span>{clock(left)}</span>
        </span>
        {activeHere && <button type="button" className="quiet sprint-focus-pause" aria-label={t('pause')}
          title={t('pause')} disabled={pending || props.busy} onClick={() => void act('pause')}>
          <Pause size={19} aria-hidden="true" />
        </button>}
        {props.children ?? (
          <details className="guided-tools" onKeyDown={event => {
            if (event.key !== 'Escape' || !event.currentTarget.open) return;
            event.stopPropagation();
            event.currentTarget.open = false;
            event.currentTarget.querySelector('summary')?.focus();
          }}>
            <summary aria-label={tr('common:更多选项')} title={tr('common:更多选项')}><MoreHorizontal size={21} /></summary>
            <div className="guided-tools-popover">{menuItems}</div>
          </details>
        )}
      </GuidedFocusHeader>
    );
    return (
      <section className={'sprint-focus-room' + (immersive ? ' sprint-immersive' : '')} aria-label={t('title')}>
        {hasQuestions ? testing ? (
          <AssessmentRoom key={phaseId} session={{ ...currentSession, mode: 'test', sprint: true,
            sprintAssessment: phase?.kind === 'baseline' ? 'baseline' : 'post' }}
            finish={() => void act('next')} savedExit={() => void act('pause', true)}
            renderFocusHeader={renderFocusHeader} />
        ) : (
          <StudyView key={phaseId} sprint session={currentSession}
            finish={() => void act('next')} savedExit={() => void act('pause', true)}
            renderFocusHeader={renderFocusHeader} focusMenuItems={menuItems} />
        ) : (
          <div className="guided-practice sprint-interlude">
            {renderFocusHeader({
              onExit: () => void act('pause', true), exitLabel: tr('study:保存并退出'),
              progress: (sprint.phase / Math.max(1, sprint.phases.length)) * 100,
              progressLabel: t('itinerary'),
              position: (sprint.phase + 1) + ' / ' + sprint.phases.length,
            })}
            <div className="guided-canvas">
              <div className="guided-stage">
                <div className="sprint-interlude-content">
                  <h1>{phaseTitle}</h1>
                  {!activeHere ? <p>{sprint.budgetUsedMs ? t('paused') : t('stage.' + phase?.kind)}</p>
                    : phase?.kind === 'recall' ? <>
                      <p>{t('recallPrompt')}</p>
                      <ul className="sprint-recall-topics">
                        {phase.ids.map(id => {
                          const node = data.nodes.find(n => n.id === id);
                          return node && <li key={id}>
                            <h2>{node.title}</h2>
                            {showRecall && <MathText>{node.description}</MathText>}
                          </li>;
                        })}
                      </ul>
                    </> : <p>{t('noQuestions')}</p>}
                </div>
              </div>
              <footer className="guided-footer">
                <div className="guided-actions">
                  {!activeHere ? <button type="button" className="primary" disabled={pending} onClick={() => void act('resume')}>
                    <Play size={17} />{t(sprint.budgetUsedMs ? 'resume' : 'start')}
                  </button> : <>
                    {phase?.kind === 'recall' && <button type="button" className="quiet" onClick={() => setShowRecall(!showRecall)}>
                      {t(showRecall ? 'hideRecall' : 'showRecall')}
                    </button>}
                    <button type="button" className="primary" disabled={pending} onClick={() => void act('next')}>
                      {t('next')}<ArrowRight size={17} />
                    </button>
                  </>}
                </div>
              </footer>
            </div>
          </div>
        )}
        {error && <p className="sprint-focus-alert" role="alert">{error}</p>}
        <Dialog open={budgetOpen} onOpenChange={setBudgetOpen}>
          <DialogContent>
            <DialogTitle>{t('changeBudget')}</DialogTitle>
            <DialogDescription>{t('changeBudget.detail')}</DialogDescription>
            {sprint.adaptive && <div className="sprint-budget-part">
              <h3>{t('remaining')}</h3>
              <div className="sprint-times sprint-budget-times">
                {[15, 30, 60].map(n => <button key={n} type="button" disabled={pending}
                  onClick={() => void act({remainingMinutes: n})}>{n} {t('minuteUnit')}</button>)}
              </div>
            </div>}
            <div className="sprint-budget-part">
              <h3>{t('lastLook')}</h3>
              <div className="sprint-times last-look-times">
                {LAST_LOOK_TIMES.map(n => <button key={n} type="button" disabled={pending}
                  onClick={() => void act('pause', false, n)}>{n} {t('minuteUnit')}</button>)}
              </div>
            </div>
          </DialogContent>
        </Dialog>
        <Dialog open={endConfirm} onOpenChange={setEndConfirm}>
          <DialogContent>
            <DialogTitle>{t('end')}</DialogTitle>
            <DialogDescription>{t('endPrompt')}</DialogDescription>
            <div className="learning-actions">
              <button type="button" className="secondary" onClick={() => setEndConfirm(false)}>{tr('common:取消')}</button>
              <button type="button" className="primary" disabled={pending} onClick={() => void act('finish')}>{t('end')}</button>
            </div>
          </DialogContent>
        </Dialog>
      </section>
    );
  }

  const summary = sprintSummary(data, sprint);
  return (
    <section className="learning-frame sprint-room" aria-label={t('title')}>
      <header className="sprint-room-header">
        <div>
          <button className="quiet sprint-room-back" onClick={() => navigate('home')}><ArrowLeft size={16} />{t('home')}</button>
          <h1>{sprint.examTitle}</h1>
          <small>{subjectLabel(sprint.subject)}</small>
        </div>
      </header>
      {error && <p role="alert">{error}</p>}
      <div className="sprint-wrap-heading">
        <div><p className="sprint-kicker">{t('title')}</p><h2>{t('summary')}</h2></div>
        <button className="secondary" onClick={() => window.print()}>{t('print')}</button>
      </div>
      <dl className="sprint-metrics">
        {(
          [
            ['attempts', formatNumber(summary.answers.length)],
            ['covered', formatNumber(summary.nodeIds.length)],
            ['budget', clock(sprint.budgetUsedMs)],
            ['effective', clock(summary.effectiveMs)],
            ['elapsed', clock(summary.elapsedMs)],
            [
              'away',
              clock(Math.max(0, summary.elapsedMs - sprint.budgetUsedMs)),
            ],
          ] as const
        ).map(([key, value]) => (
          <div key={key}>
            <dt>{t(key)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {checkCanGrade && !reviewSaved && (
        <button
          className="secondary"
          disabled={pending}
          onClick={() => void gradeSavedCheck()}
        >
          {t('gradeSaved')}
        </button>
      )}
      {reviewSaved?.session && <AssessmentRoom session={reviewSaved.session}
        finish={() => setReviewSaved(undefined)} savedExit={() => setReviewSaved(undefined)} />}
      <SprintEvidencePanel sprint={sprint} />
      <Coverage scope={sprint.scope} />
      {!!summary.needsReview.length && <section className="sprint-review-sheet">
        <h2>{t('needsReview', { count: summary.needsReview.length })}</h2>
        <ol>
          {summary.needsReview.map(e => {
            const question = questions.get(e.questionId) ??
              data.historicalQuestions?.find(q => q.id === e.questionId);
            const node = data.nodes.find(n => n.id === e.nodeId);
            return <li key={e.id}>
              <strong>{node?.title ?? e.nodeId}</strong>
              {question && <MathText>{question.prompt}</MathText>}
              {question && (question.explanation || question.answer) && <div className="sprint-review-check">
                <span>{t(question.explanation ? 'keyPoint' : 'reference')}</span>
                <MathText>{question.explanation || question.answer}</MathText>
              </div>}
            </li>;
          })}
        </ol>
      </section>}
      <div className="learning-actions">
        <button className="secondary" onClick={() => navigate('sprint', sprint.id, 'last-look:5')}>
          <Clock3 size={16} />{t('lastLook')}
        </button>
        <button className="primary" onClick={() => navigate('home')}>
          {t('home')}
        </button>
        <button
          className="quiet"
          onClick={() =>
            navigate('results', 'all', 'report:' + sprint.examId)
          }
        >
          {t('report')}
        </button>
      </div>
    </section>
  );
}
