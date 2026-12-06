import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildQueue } from '../lib/engine';
import { nextVariantTarget } from '../lib/automatic-variants';
import { blankCurriculum, createLearningEligibility, eligibleExamNodes, prerequisitePractice,
  type Curriculum, type ExamScopeRule } from '../lib/learning-eligibility';
import { projectRecords } from '../lib/record-projection';
import { wrongQuestions } from '../lib/question-tools';
import { saveCurriculum } from '../lib/curriculum-client';
import { allRecords, currentNamespace, put } from '../lib/store';
import { resolveNaviContext } from '../lib/navi-context';
import { startWatchSession } from '../lib/watch-session';
import { planExamSprint } from '../lib/exam-sprint';
import type { AnswerEvent, Exam, LocalRecord, Node, Question, QueueItem, StudyData } from '../lib/model';

const now = Date.parse('2026-12-06T12:00:00Z');
const node = (id: string, prerequisites: string[] = []): Node => ({
  id, subject:'math', course:'Math',unit:'Algebra',chapter:'Functions',title:id,
  description:id, version:'1', source:'test', prerequisites, relatedNodes:[],
  examWeight:1,importance:1,skills:[{id:'skill',title:'Apply',difficulty:2}],
});
const old = node('old');
const core = node('core');
const current = node('current',['core','old']);
const q = (n:Node, id=n.id+'-q'):Question => ({
  id, nodeId:n.id, skillId:'skill', schemaVersion:1,subject:'math',type:'choice',prompt:id,answer:'a',
  options:['a','b'], explanation:'test', difficulty:2,expectedSeconds:30,
  source:'test',version:'1', variant:id,tags:[],verified:true,
});
const subjectConfig: Curriculum = {
  ...blankCurriculum(), id:'curriculum:math',kind:'curriculum', subject:'math',revision:'r1',
  phases:[{id:'early',year:'2026',term:'1',title:'期中前',ended:true},
    {id:'later',year:'2026',term:'1',title:'期中后',ended:false}],
  current:'later',
  nodes:{old:{phaseId:'early'},current:{phaseId:'later'},core:{phaseId:'early',lifecycle:'prerequisite_only'}},
};
const exam:Exam = {id:'final',title:'Final',subject:'math',date:'2026-12-07',scope:[],target:90,dailyMinutes:30};
const rule = (regime:ExamScopeRule['regime'], included:string[] = [], excluded:string[] = [], phaseIds:string[] = []) =>
  ({regime,included,excluded,phaseIds});
const answer = (question:Question, id:string, extra:Partial<AnswerEvent> = {}): AnswerEvent => ({
  id, nodeId:question.nodeId, questionId:question.id, skillId:question.skillId, subject:question.subject,
  answer:'b', score:0, source:'test', outcome:'wrong', occurredAt:new Date(now-3_600_000).toISOString(),
  displayedAt:new Date(now-3_610_000).toISOString(), revealedAt:new Date(now-3_600_000).toISOString(),
  activeThinkMs:10_000, expectedSeconds:30, difficulty:2, variant:id, usedHint:false,
  reason:'test', sessionId:'session-'+id, version:1, localDay:'2026-12-06', ...extra,
});
const data = (options:Partial<StudyData> = {}):StudyData => ({
  nodes:[old,core,current],questions:[q(old),q(old,'old-other'),q(core),q(core,'core-other'),q(current),q(current,'next')],
  events:[],exams:[exam],jobs:[subjectConfig],notes:[],materials:[],tests:[],packs:[],
  settings:{name:'test',dailyMinutes:20,surprise:true}, ...options,
});
const ids = (items:Node[])=>items.map(n=>n.id);
test('archived and prerequisites never enter today, mistakes, or automatic variants through poor scores', () => {
  const events = [answer(q(old),'1'),answer(q(old,'old-other'),'2'),answer(q(old),'3')];
  const input=data({events});
  assert.ok(buildQueue(input,{now,practice:true}).length);
  assert.ok(buildQueue(input,{now,practice:true}).every(i=>i.question.nodeId==='current'));
  assert.equal(wrongQuestions(input).length,0);
  assert.equal(nextVariantTarget(input,now),undefined);
  assert.ok(buildQueue(data({events,jobs:[]}),{now,practice:true}).some(i=>i.question.nodeId==='old'));
});
test('current, mixed, cumulative, empty explicit and exclusion each resolve independently', () => {
  const input=data();
  assert.deepEqual(ids(eligibleExamNodes(input,exam)),['current']);
  assert.deepEqual(ids(eligibleExamNodes(input,{...exam,scopeRule:rule('custom')})),[]);
  assert.deepEqual(ids(eligibleExamNodes(input,{...exam,scopeRule:rule('mixed',['old'])})),['old','current']);
  assert.deepEqual(ids(eligibleExamNodes(input,{...exam,scopeRule:rule('mixed',['old'],['old'])})),['current']);
  assert.deepEqual(ids(eligibleExamNodes(input,{...exam,scopeRule:rule('cumulative',[],[],['early'])})),['old','core','current']);
});
test('exam exception ends with the exam and historical study never rewrites state', () => {
  const input=data();
  const mixed={...exam,scopeRule:rule('mixed',['old'])};
  const during=createLearningEligibility(input,{mode:'sprint',exam:mixed});
  assert.equal(during.node(old).exception,true);
  assert.equal(createLearningEligibility(input,{mode:'sprint',exam:{...mixed,result:{
    score:90,maxScore:100,credits:1,recordedAt:exam.date,
  }}}).node(old).allowed,false);
  assert.equal(createLearningEligibility(input,{mode:'history'}).node(old).allowed,true);
  assert.equal(createLearningEligibility(input,{mode:'today'}).node(old).allowed,false);
});
test('documented prerequisite errors trigger bounded short practice and return to the original item', () => {
  const attempt=answer(q(current),'a');
  const queue:QueueItem[]=[q(current),q(current,'next')].map(question=>({question,priority:1,reason:'test'}));
  assert.equal(prerequisitePractice(data({events:[attempt]}),queue,0,attempt,60),queue);
  attempt.targets=[{nodeId:'core',skillId:'skill',weight:1,score:0}];
  const input=data({events:[attempt]});
  assert.equal(prerequisitePractice(input,queue,0,attempt,20),queue);
  const sequence=prerequisitePractice(input,queue,0,attempt,60);
  assert.deepEqual(sequence.map(i=>i.question.id),['current-q','core-q','core-other','next']);
  assert.deepEqual(prerequisitePractice(input,sequence,1,{...attempt,score:1},30).map(i=>i.question.id),['current-q','core-q','next']);
});
test('shared pack membership and re-import preserve an explicit lifecycle override', () => {
  const first={id:'first',title:'First',version:'1',subject:'math',nodeIds:['old','current']};
  const second={...first,id:'second',nodeIds:['old','current']};
  const config={...subjectConfig,nodes:{old:{lifecycle:'archived' as const}},packs:{first:'early',second:'later'}};
  const packs=[first,second] as StudyData['packs'];
  const eligibility=createLearningEligibility(data({jobs:[config],packs}),{mode:'practice'});
  assert.equal(eligibility.node(old).allowed,false);
  assert.equal(eligibility.node(current).allowed,true);
  const updated=packs.map(pack=>({...pack,version:'2'}));
  assert.equal(createLearningEligibility(data({jobs:[config],packs:updated}),{mode:'practice'}).node(old).allowed,false);
});
test('multipart preserves dependency structure and rejects any explicitly excluded subtopic', () => {
  const combined = {...q(current),type:'multipart',advanced:{kind:'multipart',version:1,parts:[
    {id:'one',points:1,question:q(core),dependsOn:[]},
    {id:'two',points:1,question:q(current),dependsOn:['one']},
  ]}} as Question;
  const input=data(), before=JSON.stringify(combined);
  assert.equal(createLearningEligibility(input,{mode:'sprint',exam}).question(combined).allowed,true);
  assert.equal(createLearningEligibility(input,{mode:'sprint',exam:{...exam,scopeRule:rule('mixed',[],['core'])}}).
    question(combined).reason,'scope-mismatch');
  assert.equal(JSON.stringify(combined),before);
});
test('reprojection keeps answers, scores and formal snapshots and filters only remaining ordinary practice', () => {
  const history=answer(q(old),'first',{sessionId:'review', grade:{score:0,maxScore:1,
    criteria:[],referenceSnapshot:'original',label:'test',exampleAnswer:'',feedback:'',model:'rules'}});
  const items=[q(old),q(old,'old-other'),q(current)].map(question=>({question,priority:1,reason:'test'}));
  const row=(kind:LocalRecord['kind'], payload:any):LocalRecord=>({
    id:payload.id,kind,payload,deleted:false,updated_at:new Date(now).toISOString(),
  });
  const result={...exam,result:{score:90,maxScore:100,credits:1,recordedAt:exam.date}};
  const output=projectRecords([
    ...data().nodes.map(n=>row('node',n)),...data().questions.map(question=>row('question',question)),
    row('job',subjectConfig),row('event',history),row('exam',result),
    ...['review','test','history'].map(mode=>row('job',{id:mode,kind:'session',status:'active',items,
      mode:mode==='history'?'review':mode,scopeMode:mode==='history'?'history':undefined})),
  ]);
  assert.deepEqual(output.jobs!.find(j=>j.id==='review').items.map((i:QueueItem)=>i.question.id),['old-q','current-q']);
  assert.deepEqual(output.jobs!.find(j=>j.id==='test').items,items);
  assert.deepEqual(output.jobs!.find(j=>j.id==='history').items,items);
  assert.deepEqual(output.events,[{...history,voidedBy:undefined}]);
  assert.deepEqual(output.exams,[result]);
});
test('offline curriculum write, stale-revision protection, and undo are scoped to the local account', async () => {
  const ns=currentNamespace();
  await put('node',old,old.id,false,ns);
  await saveCurriculum('math',undefined,subjectConfig,ns);
  const stored=(await allRecords(ns)).find(row=>row.id===subjectConfig.id)!;
  assert.equal(stored.kind,'job');
  assert.equal((await allRecords('another-account')).length,0);
  await assert.rejects(saveCurriculum('math',undefined,subjectConfig,ns),/conflict/);
  await assert.rejects(saveCurriculum('math',stored.payload.revision,subjectConfig,'another-account'),/conflict/);
  await saveCurriculum('math',stored.payload.revision,subjectConfig,ns,true);
  const restored=projectRecords(await allRecords(ns));
  assert.equal(createLearningEligibility(restored,{mode:'today'}).node(old).allowed,true);
});

test('Navi, Watch and general queues agree on archived eligibility', () => {
  const input=data();
  const navi=resolveNaviContext(input,{type:'subject',id:'math'},'old');
  assert.deepEqual(navi.knowledge_refs,['current']);
  assert.equal(JSON.parse(navi.relevant_content).inactiveTopics.some((row:{id:string})=>row.id==='old'),true);
  const watch=startWatchSession(input,{sessionId:'watch-session:watch1:now',subject:'math'},'watch1',now);
  assert.ok(watch.items.every(item=>item.question.nodeId==='current'));
  assert.throws(()=>startWatchSession(input,{sessionId:'watch-session:watch1:offline',subject:'math',
    questionIds:['old-q']},'watch1',now),/离线任务/);
});

test('mixed exam scope opens only the selected history and sprint includes the exception', () => {
  const mixed={...exam,scopeRule:rule('mixed',['old'],['core'])};
  const input=data({exams:[mixed]});
  const sprint=planExamSprint(input,mixed,15,'review',undefined,now);
  assert.ok(sprint);
  assert.deepEqual(sprint.scope,['old','current']);
  assert.ok(sprint.phases.every(phase=>phase.ids.every(id=>!id.startsWith('core'))));
  assert.equal(createLearningEligibility(input,{mode:'sprint',exam:mixed,now:now+3*86_400_000}).node(old).allowed,false);
});

test('ending a phase, adding an exam exception, and undoing both is atomic', async () => {
  const ns=currentNamespace();
  const base={...blankCurriculum(), phases:subjectConfig.phases.map(p=>({...p,ended:false})),
    current:'early', nodes:{old:{phaseId:'early'},current:{phaseId:'later'}}};
  const first=await allRecords(ns);
  const prior=first.find(r=>r.id===subjectConfig.id)?.payload.revision;
  await put('exam',exam,exam.id,false,ns);
  await saveCurriculum('math',prior,base,ns);
  const saved=(await allRecords(ns)).find(r=>r.id===subjectConfig.id)!.payload;
  const end={...base,phases:subjectConfig.phases,current:'later'};
  await assert.rejects(saveCurriculum('math',saved.revision,end,ns,false,{examId:exam.id,nodeIds:['missing']}),/conflict/);
  assert.equal((await allRecords(ns)).find(r=>r.id===subjectConfig.id)!.payload.current,'early');
  await saveCurriculum('math',saved.revision,end,ns,false,{examId:exam.id,nodeIds:['old']});
  const records=await allRecords(ns), changed=projectRecords(records);
  const phase=changed.jobs!.find(j=>j.id===subjectConfig.id);
  assert.equal(phase.current,'later');
  assert.equal(changed.exams[0].scopeRule?.included[0],'old');
  assert.equal(createLearningEligibility(changed,{mode:'today'}).node(old).allowed,false);
  assert.equal(createLearningEligibility(changed,{mode:'sprint',exam:changed.exams[0],now}).node(old).allowed,true);
  await saveCurriculum('math',phase.revision,end,ns,true);
  const restored=projectRecords(await allRecords(ns));
  assert.equal(restored.exams[0].scopeRule,undefined);
  assert.equal(createLearningEligibility(restored,{mode:'today'}).node(old).allowed,true);
});
