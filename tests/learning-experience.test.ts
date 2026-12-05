import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,schoolExam,attempt} from './study-plan-fixtures';
import {buildLastLook,planExamSprint,replanExamSprint,sprintCoverage,sprintPhaseId,sprintReviewValue,sprintSummary,sprintTimeLeft,type ExamSprint} from '../lib/exam-sprint';
import {startExamSprint,updateExamSprint} from '../lib/exam-sprint-client';
import {checkInSettings,learningProfile,recommendStudyMode,type CheckInDraft} from '../lib/learning-check-in';
import {saveLearningCheckIn} from '../lib/learning-check-in-client';
import {DEFAULT_GPA, examFeedback, examGpa,pendingExamScores,validateGpaConfig} from '../lib/exam-outcomes';
import {deferExamScore,saveExamReview,saveExamScore} from '../lib/exam-outcome-client';
import {newAssessment,scoreAssessment} from '../lib/assessment';
import {currentNamespace,loadData,put,switchAccount} from '../lib/store';
import {localDay,type Exam} from '../lib/model';
import {parseWorkspaceRoute,workspaceHash} from '../lib/workspace-route';

const now=Date.now();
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
  assert.equal(plan.phases[0].kind, 'diagnose');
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
