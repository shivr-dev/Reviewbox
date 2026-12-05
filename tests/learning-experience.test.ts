import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,schoolExam,attempt} from './study-plan-fixtures';
import {buildLastLook,planExamSprint,replanExamSprint,sprintCoverage,sprintPhaseId,sprintReviewValue,sprintSummary,sprintTimeLeft,type ExamSprint} from '../lib/exam-sprint';
import {startExamSprint,updateExamSprint} from '../lib/exam-sprint-client';
import {adaptPracticeIntervention,delayedSprintId,sprintEvaluation,sprintInterventions,sprintRetentionQuestions} from '../lib/sprint-evidence';
import {checkInSettings,learningProfile,recommendStudyMode,type CheckInDraft} from '../lib/learning-check-in';
import {saveLearningCheckIn} from '../lib/learning-check-in-client';
import {DEFAULT_GPA, examFeedback, examGpa,pendingExamScores,validateGpaConfig} from '../lib/exam-outcomes';
import {deferExamScore,saveExamReview,saveExamScore} from '../lib/exam-outcome-client';
import {newAssessment,scoreAssessment} from '../lib/assessment';
import {currentNamespace,loadData,put,switchAccount} from '../lib/store';
import {localDay,type Exam} from '../lib/model';
import {parseWorkspaceRoute,workspaceHash} from '../lib/workspace-route';
import {autoVariantPrefix,nextVariantTarget,weaveAutomaticVariants} from '../lib/automatic-variants';
import {prepareAutomaticVariant} from '../lib/automatic-variant-client';
import {buildQueue} from '../lib/engine';
import {nextIntervention,interventionResults} from '../lib/learning-interventions';
import {transferEvidence} from '../lib/transfer-evidence';
import {analyseExamAlignment,emptyExamSources} from '../lib/exam-alignment';
import {examStrategyEvidence,examStrategySuggestion} from '../lib/exam-strategy-evidence';
import {advancedExamples} from '../lib/advanced-question-examples';

const now=Date.now();
test('repeated misses across modes can use a reusable practice source without sending the protected question', () => {
  const data = fixture();
  data.questions[1].tags = ['exam-only'];
  data.events = [
    attempt(data, 0, now - 3000, {outcome:'wrong', score:0}),
    attempt(data, 1, now - 2000, {outcome:'wrong', score:0, source:'test'}),
  ];
  assert.equal(nextVariantTarget(data, now)?.source.id, data.questions[0].id);
  assert.equal(nextVariantTarget({...data, events:[data.events[1]]}, now), undefined);
  const recentSuccess = attempt(data, 2, now - 1000);
  assert.equal(nextVariantTarget({...data, events:[...data.events, recentSuccess]}, now), undefined);
  assert.equal(nextVariantTarget({...data, events:[...data.events, {...recentSuccess, usedHint:true}]}, now)?.node.id, data.nodes[0].id);
});

test('Navi variants appear only in scoped practice and preserve the sprint assessment sets', () => {
  const data = fixture();
  data.questions = data.questions.slice(0, 6);
  const exam = schoolExam(data, now);
  data.exams = [exam];
  const original = data.questions[0];
  const q = {...original, id:autoVariantPrefix+'example', prompt:'A different question', variant:'fresh',
    transferFrom:original.id, verification:{at:new Date(now-1000).toISOString(), method:'test', solverCount:3}};
  const withVariant = {...data, practiceVariants:[q]};
  const items = data.questions.slice(0, 2).map(question => ({question, reason:'pack', priority:1}));
  assert.deepEqual(weaveAutomaticVariants(withVariant, items, {now}).map(i => i.question.id),
    [items[0].question.id, items[1].question.id, q.id]);
  assert.equal(weaveAutomaticVariants(withVariant, items, {now,seconds:15,estimate:() => 60}), items);
  assert.equal(weaveAutomaticVariants({...withVariant, events:[
    attempt(data, 0, now, {questionId:q.id, outcome:'wrong', score:0}),
  ]}, items, {now}), items);
  const control = planExamSprint(data, exam, 15, 'review', undefined, now)!;
  const plan = planExamSprint(withVariant, exam, 15, 'review', undefined, now)!;
  assert.deepEqual(plan.evaluation, control.evaluation);
  assert.ok(plan.phases.find(p => p.kind === 'practice')?.ids.includes(q.id));
  assert.ok(plan.phases.every(p => p.kind === 'practice' || !p.ids.includes(q.id)));
  assert.ok(!buildQueue(withVariant, {test:true,now}).some(i => i.question.id === q.id));
});

test('background variants are independently checked, saved once across concurrent workers and kept out of the bank', async t => {
  const ns = 'automatic-variant-pipeline';
  await switchAccount(ns);
  const data = fixture();
  const source = data.questions[1];
  for (const node of data.nodes) await put('node', node);
  for (const question of data.questions) await put('question', question);
  const misses = [attempt(data, 0, now-2000, {outcome:'wrong', score:0}),
    attempt(data, 1, now-1000, {outcome:'wrong', score:0, source:'rubric', answer:'private learner response'})];
  for (const event of misses) await put('event', event);
  const requests: any[] = [];
  t.mock.method(globalThis, 'fetch', async (_path: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    if (body.action === 'generate') return Response.json({question:{...source, id:'generated',
      prompt:'At another location, use the same relationship to solve a new problem', variant:'new scenario'}});
    if (body.action === 'solve') return Response.json({solver:{answer:'A'}});
    return Response.json({pass:true});
  });
  const signal = new AbortController().signal;
  const results = await Promise.all([prepareAutomaticVariant(ns, signal), prepareAutomaticVariant(ns, signal)]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.deepEqual(requests.map(r => r.action), ['generate', 'solve', 'solve', 'solve', 'judge']);
  assert.equal(requests[0].transferFrom.id, source.id);
  assert.ok(!JSON.stringify(requests).includes('private learner response'));
  const saved = await loadData(ns);
  assert.equal(saved.practiceVariants?.length, 1);
  const generated = saved.practiceVariants![0];
  assert.equal(generated.verified, true);
  assert.equal(generated.verification?.solverCount, 3);
  assert.ok(generated.id.startsWith(autoVariantPrefix));
  assert.ok(saved.historicalQuestions?.some(q => q.id === generated.id));
  assert.ok(!saved.questions.some(q => q.id === generated.id));
  assert.equal(await prepareAutomaticVariant(ns, signal), false);
});
test('planning scenarios infer a mode and preserve the learner’s confirmed choice',()=>{
  assert.equal(recommendStudyMode(),undefined);
  assert.equal(recommendStudyMode({start:'auto',adjust:'auto'}),'auto');
  assert.equal(recommendStudyMode({start:'manual',adjust:'manual'}),'manual');
  assert.equal(recommendStudyMode({start:'auto',adjust:'manual',confirmed:'manual'}),'guided');
  const data=fixture();
  const profile={...learningProfile(data),mode:'manual' as const};
  const settings=checkInSettings(data,profile,new Date(now).toISOString());
  assert.equal(settings.studyMode,'manual');
  assert.equal(settings.studyAutoStart,undefined);
  settings.studyMode='guided';
  assert.equal(learningProfile({...data,settings}).mode,'guided');
});
test('short sessions preserve scope, prerequisite order and independent checking',()=>{
  const d=fixture(), exam:Exam=schoolExam(d,now), allowed=d.nodes.slice(0,2).map(n=>n.id);
  exam.scope=allowed;
  d.exams=[exam];
  d.nodes.forEach(n=>n.description='Review terms');
  const plan=planExamSprint(d,exam,10,'review',undefined,now)!;
  const long=planExamSprint(d,exam,30,'review',undefined,now)!;
  assert.ok(plan&&long);
  const work=plan.phases.filter(p=>p.kind!=='recall');
  const ids=work.flatMap(p=>p.ids);
  assert.equal(ids.length,new Set(ids).size);
  assert.ok(plan.phases.reduce((sum,p)=>sum+p.seconds,0)<=600);
  assert.ok(long.phases.flatMap(p=>p.ids).length>plan.phases.flatMap(p=>p.ids).length);
  assert.ok(ids.every(id=>allowed.includes(d.questions.find(q=>q.id===id)!.nodeId)));
  assert.equal(planExamSprint(d,exam,10,'review',[],now),null);
  d.nodes[1].prerequisites=[d.nodes[2].id];
  const remedial=planExamSprint(d,exam,10,'check',[allowed[1]],now)!;
  const practices=remedial.phases.find(p=>p.kind==='practice')!;
  assert.ok(practices.ids.every(id=>d.questions.find(q=>q.id===id)?.nodeId===d.nodes[2].id));
  assert.ok(!remedial.phases.some(p=>p.kind==='check'));
  assert.equal(planExamSprint({...d,questions:[]},exam,10,'review',undefined,now),null);
});

test('exam usage persists separately from interaction mode and starts with a school-length sprint', () => {
  const data = fixture();
  const profile = {...learningProfile(data), usage:'exam' as const, mode:'manual' as const, minutes:90};
  const saved = checkInSettings(data, profile, new Date(now).toISOString());
  assert.equal(saved.learningProfile?.usage, 'exam');
  assert.equal(saved.studyMode, 'manual');
  assert.equal(saved.sprintPreferences?.minutes, 30);
  assert.equal(saved.dailyMinutes, 90);
});

test('review value favors recoverable points per minute over a long, low-weight weak topic', () => {
  const valuable = {examWeight:.9, mastery:.55, recentMiss:true, difficulty:2, seconds:120};
  const timeSink = {examWeight:.4, mastery:.2, recentMiss:true, difficulty:5, seconds:900};
  assert.ok(sprintReviewValue(valuable) > sprintReviewValue(timeSink));
  assert.ok(sprintReviewValue({...valuable, mastery:.92, recentMiss:false}) < sprintReviewValue(valuable));
  assert.ok(sprintReviewValue({...valuable, recentMiss:false, feedback:.1}) > sprintReviewValue({...valuable, recentMiss:false}));
});

test('Last Look uses scoped source material and the latest valid outcome', () => {
  const data = fixture();
  data.nodes[0].description = 'Recall the original notes';
  data.questions[1].memoryFamily = 'formula';
  data.events = [attempt(data, 0, now - 1500, {outcome:'wrong', score:0}),
    attempt(data, 2, now - 1200, {outcome:'wrong', score:0}), attempt(data, 2, now - 1000),
    attempt(data, 8, now - 3000, {outcome:'wrong', score:0})];
  const cards = buildLastLook(data, [data.nodes[0].id], 3, now);
  assert.deepEqual(cards.map(card => card.kind), ['miss', 'formula', 'topic']);
  assert.equal(cards[0].text, data.questions[0].explanation);
  assert.equal(cards[1].text, data.questions[1].answer);
  assert.equal(cards[2].text, data.nodes[0].description);
});

test('adjusting remaining sprint time retains the current group, elapsed time and timer lease', async () => {
  await switchAccount('learning4-sprint-rebudget');
  const ns = currentNamespace(), data = fixture(), exam = schoolExam(data, now);
  for (const node of data.nodes) await put('node', node);
  for (const question of data.questions) await put('question', question);
  await put('exam', exam);
  const planned = await startExamSprint(exam.id, 90, 'review', undefined, ns);
  const active = await updateExamSprint(planned.id, 'tab-a', 'resume', 0, ns, now);
  await assert.rejects(() => updateExamSprint(planned.id, 'tab-b', {remainingMinutes:30}, 0, ns, now + 1000), /active/);
  const revised = await updateExamSprint(planned.id, 'tab-a', {remainingMinutes:30}, 0, ns, now + 5000);
  assert.deepEqual(revised.phases[0], active.phases[0]);
  assert.equal(revised.budgetUsedMs, 5000);
  assert.equal(sprintTimeLeft(revised, now + 5000), 30 * 60_000);
  assert.equal(revised.timerOwner, 'tab-a');
  assert.equal(sprintPhaseId(revised), sprintPhaseId(active));
});

test('exam-eve sprint reprioritizes variants, retests the same day and preserves completed group IDs', () => {
  const midday = new Date(now);
  midday.setHours(12, 0, 0, 0);
  const at = +midday, data = fixture(), exam = schoolExam(data, at, 1);
  data.exams = [exam];
  const plan = planExamSprint(data, exam, 180, 'review', undefined, at)!;
  assert.ok(plan.adaptive);
  assert.equal(plan.phases[0].kind, 'baseline');
  assert.equal(planExamSprint(data, exam, 181, 'review', undefined, at), null);
  const diagnostic = plan.phases[0];
  const missed = diagnostic.ids[0], index = data.questions.findIndex(q => q.id === missed);
  data.events = [attempt(data, index, at, {outcome: 'wrong', score: 0, sessionId: 'sprint:phase:0'})];
  const sprint: ExamSprint = {
    ...plan, id: 'sprint', kind: 'exam-sprint', status: 'running', startedAt: midday.toISOString(), phase: 0, budgetUsedMs: 120_000,
  };
  const remaining = replanExamSprint(data, sprint, 178 * 60, at);
  assert.deepEqual(remaining[0], diagnostic);
  assert.ok(remaining.some(p => p.kind === 'retest' && p.ids.includes(missed)));
  assert.ok(remaining.some(p => p.kind === 'practice' && p.ids.some(id => data.questions.find(q => q.id === id)?.nodeId === data.questions[index].nodeId)));
  assert.ok(!remaining.find(p => p.kind === 'check')?.ids.includes(missed));
  assert.ok(remaining.slice(1).reduce((sum, p) => sum + p.seconds, 0) <= 178 * 60);
  assert.ok(planExamSprint(data, exam, 30, 'review', undefined, at)?.phases
    .some(p => p.kind === 'retest' && p.ids.includes(missed)));
});

test('matched verification reserves fresh forms, requires actual practice, and opens delayed verification on a later day', () => {
  const data=fixture(), date=new Date(now);
  date.setHours(12,0,0,0);
  const at=+date, exam=schoolExam(data,at,2);
  data.exams=[exam];
  const duplicate={...data.questions[1], id:'duplicate', prompt:data.questions[0].prompt, variant:'duplicate-variant'};
  data.questions.push(duplicate);
  data.events=[attempt(data,0,at-5000)];
  const plan=planExamSprint(data,exam,30,'review',undefined,at)!;
  assert.ok(plan.evaluation?.length);
  assert.ok(!plan.phases.filter(p=>p.kind==='check'||p.kind==='baseline').some(p=>p.ids.includes(duplicate.id)));
  const pair=plan.evaluation![0];
  assert.ok(pair.delayed);
  assert.ok(!plan.phases.some(p=>p.ids.includes(pair.delayed!.id)));
  const sprint: ExamSprint={...plan,id:'matched-sprint',kind:'exam-sprint',status:'complete',phase:plan.phases.length,
    startedAt:date.toISOString(),endedAt:new Date(at+3000).toISOString(),budgetUsedMs:3000};
  const event=(id:string, stamp:number, phase:number, extra={} as Parameters<typeof attempt>[3]) =>
    attempt(data,data.questions.findIndex(q=>q.id===id),stamp,{source:'test',sessionId:sprintPhaseId(sprint,phase),...extra});
  data.events.push(
    event(pair.before.id,at,0,{outcome:'wrong',score:0}),
    event(pair.after.id,at+2000,plan.phases.findIndex(p=>p.kind==='check')),
  );
  assert.equal(sprintEvaluation(data,sprint,at+5000).matched.length,0);
  const practiceIndex=plan.phases.findIndex(p=>p.ids.includes(pair.practice.id));
  assert.equal(plan.phases[practiceIndex].kind,'practice');
  data.events.push(event(pair.practice.id,at+1000,practiceIndex,{source:'self',usedHint:true}));
  assert.equal(sprintEvaluation(data,sprint,at+5000).matched.length,1);
  assert.equal(sprintRetentionQuestions(data,sprint,at+5000).length,0);
  const tomorrow=new Date(at);tomorrow.setDate(tomorrow.getDate()+1);
  assert.equal(sprintRetentionQuestions(data,sprint,+tomorrow)[0].id,pair.delayed!.id);
  data.events.push(event(pair.delayed!.id,+tomorrow,0,{sessionId:delayedSprintId(sprint)}));
  assert.equal(sprintEvaluation(data,sprint,+tomorrow).delayedMatched.length,1);
  data.questions.find(q=>q.id===pair.after.id)!.version='changed';
  assert.equal(sprintEvaluation(data,sprint,+tomorrow).matched.length,0);
});

test('a process diagnosis needs corroboration from a distinct task before changing sprint priorities', () => {
  const data=fixture(), sessionId='sprint:phase:0';
  data.questions[0].cognitiveAttributes=['calculation'];
  data.questions[1].cognitiveAttributes=['calculation'];
  data.events=[attempt(data,0,now-2000,{sessionId}),
    attempt(data,1,now,{sessionId,outcome:'wrong',score:0})];
  const ids=new Set([sessionId]);
  assert.equal(sprintInterventions(data,data.events,ids).length,0);
  const process={id:'process-evidence:one',kind:'process-evidence',questionId:data.questions[0].id,
    questionVersion:data.questions[0].version,sessionId,steps:['calculation step'],at:new Date(now-2100).toISOString(),
    afterReveal:false,result:{status:'first-error',firstStep:0,quote:'calculation',attribute:'calculation',
      explanation:'Arithmetic slip',suggestion:'Check the operation',confidence:.9}};
  data.jobs=[process];
  assert.equal(sprintInterventions(data,data.events,ids)[0]?.attribute,'calculation');
  process.afterReveal=true;
  assert.equal(sprintInterventions(data,data.events,ids).length,0);
});

test('diagnostic probes branch from independently scored attempts and teaching is followed by a fresh check', () => {
  const d=fixture(), node=d.nodes[0], exam=schoolExam(d,now);
  d.exams=[exam];
  d.questions=d.questions.slice(0,8);
  d.questions.forEach(q => {q.cognitiveAttributes=['calculation'];});
  const base={id:'investigation',kind:'exam-sprint',adaptive:true,examId:exam.id,examTitle:exam.title,
    subject:exam.subject,scope:[node.id],minutes:60,goal:'review',status:'running',budgetUsedMs:0,
    startedAt:new Date(now-60000).toISOString(),phase:0,
    phases:[{kind:'diagnose',seconds:120,ids:d.questions.slice(0,2).map(q=>q.id)}],
  } satisfies ExamSprint;
  let run:ExamSprint=base;
  for (const i of [0,1]) d.events.push(attempt(d,i,now-4000,{sessionId:sprintPhaseId(run,0),score:0,outcome:'wrong'}));
  const responded = (kind:'probe'|'teach'|'verify', step:number, score:number) => {
    const remaining=replanExamSprint(d,run,3000,now);
    const phase=remaining[run.phase+1];
    assert.equal(phase.intervention,kind);
    assert.ok(!run.phases.slice(0,run.phase+1).some(p=>p.ids.includes(phase.ids[0])));
    run={...run,phase:run.phase+1,phases:remaining};
    const id=phase.ids[0], event=attempt(d,d.questions.findIndex(q=>q.id===id),now-step,{
      sessionId:sprintPhaseId(run),score,outcome:score?'correct':'wrong',usedHint:kind==='teach'});
    d.events.push(event);
    return {phase,event};
  };
  const first=responded('probe',3000,0);
  assert.equal(nextIntervention([{...first,event:{...first.event,outcome:'correct',score:1}}]),undefined);
  responded('probe',2500,0);
  responded('teach',2000,1);
  const check=responded('verify',1500,1);
  const byId=new Map(d.questions.map(q=>[q.id,q]));
  const answers=new Map(d.events.map(e=>[e.questionId,e]));
  assert.equal(interventionResults(run.phases,byId,answers)[0].result,'passed');
  answers.set(check.event.questionId,{...check.event,usedHint:true});
  assert.equal(interventionResults(run.phases,byId,answers)[0].result,'pending');
});

test('ordinary guided practice can pull forward an isolating probe without rewriting previous items', () => {
  const d=fixture();
  [0,1,3].forEach(i => {d.questions[i].cognitiveAttributes=['calculation'];});
  const options={sessionId:'practice',outcome:'wrong' as const,score:0};
  d.events=[attempt(d,0,now-2000,options),attempt(d,1,now-1000,options)];
  const initial=[0,1,8,3].map(i=>({question:d.questions[i],reason:'practice',priority:0}));
  const revised=adaptPracticeIntervention(d,initial,1,d.events[1]);
  assert.deepEqual(revised.slice(0,2),initial.slice(0,2));
  assert.equal(revised[2].question.id,d.questions[3].id);
  assert.equal(revised[2].intervention?.kind,'probe');
  assert.equal(revised[3],initial[2]);
  const protectedItems=initial.map(i=>({...i,reason:'课程间隔验证'}));
  assert.equal(adaptPracticeIntervention(d,protectedItems,1,d.events[1]),protectedItems);
});

test('transfer levels require fresh questions, separate previously applied concepts and timed independent evidence', () => {
  const d=fixture();
  const at=now-9000, q=d.questions;
  q[0].conceptIds=['concept-a'];
  q[1].transferFrom=q[0].id;
  q[8].conceptIds=['concept-b'];
  q[10].conceptIds=['concept-a','concept-b'];
  const timed={version:1 as const,assessment:'objective' as const,pressure:true};
  d.events=[
    attempt(d,0,at,{usedHint:true}), attempt(d,0,at+1000),
    attempt(d,8,at+2000), attempt(d,1,at+3000),
    attempt(d,10,at+4000), attempt(d,12,at+5000,{source:'test',learningEvidence:timed}),
    attempt(d,12,at+6000,{source:'test',learningEvidence:timed}),
    attempt(d,13,at+7000,{source:'test',learningEvidence:{...timed,timedOut:true}}),
  ];
  assert.deepEqual(transferEvidence(d,now).map(row=>row.level),
    ['understood','application','application','variant','combined','exam','application']);
});

test('exam alignment compares outline, paper and rubric with the selected pack and reports unmatched requirements', () => {
  const d=fixture(), exam=schoolExam(d,now);
  const [a,b]=d.nodes;
  a.title='平衡力';
  b.title='牛顿第一定律';
  d.questions[0].prompt='解释原因：平衡力为什么不会改变运动状态？';
  d.questions[8].prompt='证明牛顿第一定律的推论';
  d.packs=[{id:'aligned',title:'复习包',subject:exam.subject,description:'',version:'1',changelog:'',
    compatibility:'',questionIds:[d.questions[0].id]}];
  const sources=emptyExamSources();
  sources.outline.text='平衡力；牛顿第一定律';
  sources.paper.text='平衡力，解释原因。电路故障分析';
  sources.rubric.text='牛顿第一定律，证明每一步';
  const alignment=analyseExamAlignment(d,exam,sources,'aligned',now);
  assert.ok(alignment.rows.some(r=>r.node.id===a.id && r.method==='explanation' &&
    r.count===1 && r.sources.includes('paper')));
  assert.ok(alignment.rows.some(r=>r.node.id===b.id && r.method==='proof' &&
    r.count===0 && r.sources.includes('rubric')));
  assert.ok(alignment.unmatched.some(row=>row.text.includes('电路故障')));
  assert.equal(analyseExamAlignment(d,exam,sources,'',now).rows.find(row=>row.method==='proof')?.count,1);
});

test('cross-exam strategy comparisons count each real exam once and require repeated comparable checks', () => {
  const d=fixture(), base=now-20*86_400_000;
  const choices=[['review',0,0,1,1],['review',4,0,1,1],['weakness',8,.6,.65,.65],['weakness',12,.6,.65,.65]] as const;
  choices.forEach(([goal, offset, before, after, delayed],index)=>{
    const stamp=base+index*2*86_400_000, exam={...schoolExam(d,stamp,1),id:'real-'+index,
      result:{score:74+index,maxScore:100,credits:1,recordedAt:new Date(stamp+2*86_400_000).toISOString()}};
    const questions=d.questions.slice(offset,offset+4);
    const item=(j:number)=>({id:questions[j].id,version:questions[j].version});
    const sprint:ExamSprint={id:'compared-'+index,goal,kind:'exam-sprint',examId:exam.id,examTitle:exam.title,
      subject:exam.subject,scope:[questions[0].nodeId],minutes:30,status:'complete',phase:3,
      budgetUsedMs:240000,startedAt:new Date(stamp).toISOString(),endedAt:new Date(stamp+240000).toISOString(),
      phases:[{kind:'baseline',ids:[item(0).id],seconds:60},{kind:'practice',ids:[item(1).id],seconds:60},
        {kind:'check',ids:[item(2).id],seconds:60}],
      evaluation:[{before:item(0),practice:item(1),after:item(2),delayed:item(3),nodeId:questions[0].nodeId}],
    };
    d.exams.push(exam);
    d.jobs!.push(sprint);
    d.events.push(
      attempt(d,offset,stamp,{source:'test',sessionId:sprintPhaseId(sprint,0),score:before}),
      attempt(d,offset+1,stamp+60000,{sessionId:sprintPhaseId(sprint,1)}),
      attempt(d,offset+2,stamp+120000,{source:'test',sessionId:sprintPhaseId(sprint,2),score:after}),
      attempt(d,offset+3,stamp+86_400_000,{source:'test',sessionId:delayedSprintId(sprint),score:delayed}),
    );
  });
  d.jobs!.push({...d.jobs![0],id:'same-exam-without-paired-answers'});
  const groups=examStrategyEvidence(d,d.nodes[0].subject,now);
  assert.equal(groups.find(row=>row.goal==='review')?.count,2);
  assert.equal(groups.find(row=>row.goal==='review')?.gain,1);
  assert.equal(groups.find(row=>row.goal==='weakness')?.retained,2);
  assert.equal(examStrategySuggestion(d,d.nodes[0].subject,now),undefined);
  d.jobs![0].goal='check';
  assert.equal(examStrategyEvidence(d,d.nodes[0].subject,now).some(row=>row.exams.some(x=>x.exam.id==='real-0')),false);
});

test('a successful repeat only clears the weakness; a fresh check verifies the approach', () => {
  const data = fixture(), questions = data.questions.slice(0,2);
  const wrong = attempt(data, 0, now - 2000, {outcome:'wrong', score:0});
  const checked = attempt(data, 0, now - 1000, {source:'test'});
  assert.equal(sprintCoverage(questions,[wrong, checked])[0].status, 'practiced');
  const transfer = attempt(data, 1, now, {source:'test'});
  assert.equal(sprintCoverage(questions,[wrong, checked, transfer])[0].status, 'verified');
  assert.equal(sprintCoverage(questions,[wrong, checked, {...transfer, usedHint:true}])[0].status, 'practiced');
});

test('sprint written answers can be independently submitted and checked locally against the reference', async () => {
  await switchAccount('learning4-sprint-written');
  const question = {...fixture().questions[0], type: 'subjective', answer: 'reference'};
  const session = {id:'written-check', title:'Written check', mode:'test' as const, sprint:true,
    items:[{question, reason:'sprint', priority:0}]};
  const draft = {...newAssessment(session), status:'grading' as const,
    answers:{[question.id]:'my independent answer'}, submittedAt:new Date(now).toISOString()};
  assert.equal((await scoreAssessment(session, draft)).status, 'grading');
  assert.equal((await loadData()).events.length, 0);
  assert.equal((await scoreAssessment(session, draft, {questionId:question.id, outcome:'correct'})).status, 'complete');
  const events = (await loadData()).events;
  assert.equal(events[0].answer, 'my independent answer');
  assert.equal(events[0].learningEvidence?.assessment, 'self');
  assert.equal(sprintCoverage([question], events)[0].status, 'practiced');
});

test('structured test answers can be checked against the reference after submission without AI', async () => {
  await switchAccount('structured-assessment-self-check');
  const question=advancedExamples().questions.find(q=>q.type==='experiment_design')!;
  const session={id:'structured-check',title:'Experiment design',mode:'test' as const,
    items:[{question,reason:'assessment',priority:0}]};
  const answer=JSON.stringify({fields:{independent:'摆长',procedure:'分别测量十个周期的时间，再除以十。'}});
  const draft={...newAssessment(session),answers:{[question.id]:answer}};
  const manual={questionId:question.id,structured:{procedure:.5}};
  await assert.rejects(scoreAssessment(session,draft,manual),/请先交卷/);
  const submitted={...draft,status:'grading' as const,submittedAt:new Date().toISOString()};
  assert.equal((await scoreAssessment(session,submitted,undefined,currentNamespace(),false)).status,'grading');
  assert.equal((await scoreAssessment(session,submitted,manual)).status,'complete');
  const [event]=(await loadData()).events;
  assert.equal(event.learningEvidence?.assessment,'self');
  assert.equal(event.structuredGrade?.criteria.find(row=>row.id==='procedure')?.earned,2);
  assert.equal(event.structuredGrade?.criteria.find(row=>row.id==='independent')?.earned,2);
});

test('Check-in draft survives and finishing twice retains grades, configuration and one linked exam',async()=>{
  await switchAccount('learning4-checkin');
  const d=fixture();
  const exam=schoolExam(d,now);
  const existing={...d.settings,name:'Existing learner',examGpa:{...DEFAULT_GPA,scale:5},unrelated:'keep'};
  await put('setting',existing,'settings');
  const profile={...learningProfile(d),stage:'high' as const, usage:'exam' as const,priorities:['math' as const],subjects:['math' as const,'english' as const],minutes:30,mode:'auto' as const};
  const draft:CheckInDraft={step:'goals',profile,examKey:'check-in-exam:stable',exam:{...exam,scoreReminder:false}};
  await saveLearningCheckIn(draft);
  assert.equal((await loadData()).settings.learningCheckIn?.examKey,draft.examKey);
  assert.equal((await loadData()).settings.dailyMinutes,existing.dailyMinutes);
  await assert.rejects(()=>saveLearningCheckIn({...draft,step:'ready'},{complete:true}),/agreement/);
  await saveLearningCheckIn({...draft,step:'account'},{sharing:false});
  await Promise.all([saveLearningCheckIn({...draft,step:'ready'},{complete:true}),saveLearningCheckIn({...draft,step:'ready'},{complete:true})]);
  const saved=await loadData();
  assert.equal(saved.exams.length,1);
  assert.equal(saved.exams[0].scoreReminderEnabled,false);
  assert.equal(saved.settings.examGpa?.scale,5);
  assert.equal(saved.settings.productDataCollection?.enabled,false);
  assert.equal(saved.settings.learningCheckIn,undefined);
  assert.equal(saved.settings.studyMode,'auto');
  assert.equal(saved.settings.sprintPreferences?.minutes,30);
  assert.equal(saved.settings.assistant?.weights.math,2);
  assert.equal(checkInSettings(saved,profile,new Date().toISOString()).assistant?.onboardedAt,saved.settings.assistant?.onboardedAt);
});

test('Sprint pauses on exit, resumes safely, and independently checks only answered questions', async()=>{
  await switchAccount('learning4-sprint');
  const ns=currentNamespace(), d=fixture(), exam=schoolExam(d,now);
  for(const row of [...d.nodes,...d.questions]) await put('skills' in row?'node':'question',row);
  await put('exam',exam);
  await put('job',{id:'ordinary-run',kind:'session',status:'active',mode:'review',items:[]},'active-session');
  let [sprint,retry]=await Promise.all([startExamSprint(exam.id,10,'check',undefined,ns),startExamSprint(exam.id,10,'check',undefined,ns)]);
  assert.equal(sprint.id,retry.id);
  const roundTrip=parseWorkspaceRoute(workspaceHash({page:'sprint',subject:sprint.id}));
  assert.equal(roundTrip.subject,sprint.id);
  const t=Date.now();
  sprint=await updateExamSprint(sprint.id,'tab-a','resume',0,ns,t);
  await assert.rejects(()=>updateExamSprint(sprint.id,'tab-b','resume',0,ns,t+1000),/active/);
  sprint=await updateExamSprint(sprint.id,'tab-a','tick',0,ns,t+4000);
  sprint=await updateExamSprint(sprint.id,'tab-a','pause',0,ns,t+5000);
  assert.equal(sprintTimeLeft(sprint,t+200000),595000);
  sprint=await updateExamSprint(sprint.id,'tab-b','resume',sprint.phase,ns,t+200001);
  const phaseIndex=sprint.phases.findIndex(p=>p.kind==='check');
  assert.ok(phaseIndex>=0);
  const session={id:sprintPhaseId(sprint,phaseIndex),title:'Self-check',mode:'test' as const,sprint:true,
    items:sprint.phases[phaseIndex].ids.map(id=>({question:d.questions.find(q=>q.id===id)!,priority:0,reason:'sprint'}))};
  assert.ok(session.items.length>1);
  const question=session.items[0].question;
  const draft={...newAssessment(session),status:'grading' as const,submittedAt:new Date().toISOString(),answers:{[question.id]:question.answer}};
  const scored=await scoreAssessment(session,draft,undefined,ns);
  assert.equal(scored.status,'complete');
  await scoreAssessment(session,draft,undefined,ns);
  const old=await loadData();
  assert.equal(sprintSummary(old,sprint).answers.length,1);
  assert.equal(old.tests.length,0);
  assert.ok(old.jobs?.some(j=>j.id==='ordinary-run'&&j.status==='active'));
  await switchAccount('learning4-other');
  await assert.rejects(()=>updateExamSprint(sprint.id,'tab-b','finish',0,ns),/account/);
  assert.ok(!(await loadData()).jobs?.some(j=>j.id===sprint.id));
});

test('post-exam feedback prioritizes verification, GPA bands retain grade meaning and deferred scores stay empty',async()=>{
  await switchAccount('learning4-result');
  const d=fixture(), exam:Exam=schoolExam(d,now,-1);
  await put('node',d.nodes[0]);
  await put('exam',exam);
  await deferExamScore(exam.id);
  const awaiting=await loadData();
  assert.equal(pendingExamScores(awaiting).length,0);
  assert.equal(examGpa(awaiting).value,null);
  await saveExamScore(exam.id,{score:85,maxScore:100,credits:2,recordedAt:new Date().toISOString()});
  await saveExamReview(exam.id,{expectation:'met',causes:['timing'],nodeIds:[d.nodes[0].id],followUp:true});
  const saved=await loadData();
  assert.equal(saved.events.length,0);
  assert.ok(examFeedback(saved,'math',d.nodes[0].id)!.boost>0);
  assert.equal(examFeedback(saved,'math',d.nodes[1].id)!.boost,0);
  assert.equal(examGpa(saved).configured,false);
  assert.equal(examGpa(saved).value,3.4);
  saved.settings.examGpa=validateGpaConfig({...DEFAULT_GPA,bands:[{minimum:0,points:0,label:'F'},{minimum:82,points:3.7,label:'A-'}]});
  assert.equal(examGpa(saved).configured,true);
  assert.equal(examGpa(saved).value,3.7);
  assert.equal(examGpa(saved).rows[0].grade,'A-');
  assert.throws(()=>validateGpaConfig({...DEFAULT_GPA,bands:[{minimum:82,points:3.7}]}),/GPA_BANDS/);
});
