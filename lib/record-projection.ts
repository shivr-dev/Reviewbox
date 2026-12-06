import { projectQuality } from './question-quality';
import { createLearningEligibility } from './learning-eligibility';
import type { LocalRecord, QueueItem, StudyData } from './model';
import {blockedPackRecord,packRemovalGuards} from './pack-removal';
import { clearedExamRuns, simulationRunId } from './exam-run-cleanup';
import { isAutomaticVariant } from './automatic-variants';

/** Shared web/native projection, including course hydration and quality exclusions. */
export function projectRecords(input: LocalRecord[]): StudyData {
  const guards=packRemovalGuards(input);
  const clearedRuns = clearedExamRuns(input);
  const records = input.filter((r) => {
    if (r.deleted || blockedPackRecord(r, guards)) return false;
    const runId = simulationRunId(r);
    return !runId || !clearedRuns.has(runId);
  });
  const get = (kind: string) =>
    records.filter((r) => r.kind === kind).map((r) => r.payload);
  // Legacy web sessions use an active-session storage alias. A later canonical
  // completion must supersede that alias instead of resurrecting its active state.
  const logicalJobs=new Map<string,LocalRecord>();
  for(const row of records.filter(r=>r.kind==='job')) {
    const id=row.payload.id??row.id,previous=logicalJobs.get(id);
    const stamp=(r:LocalRecord)=>Date.parse(r.updated_at)||0;
    if(!previous||stamp(row)>stamp(previous)||(stamp(row)===stamp(previous)&&row.id===id))logicalJobs.set(id,row);
  }
  const jobs = [...logicalJobs.values()].filter(r=>!['pack-version-part','pack-removal-part','pack-studio-part'].includes(r.payload.kind)).map(r=>{
    const j=r.payload;
    if(!['active','break','queued','pending'].includes(j.status))return j;
    const blocked=new Set(guards.flatMap(g=>g.questionIds));
    const items=j.items?.filter((i:any)=>!blocked.has(i.question?.id??i.questionId));
    return items&&items.length!==j.items.length?{...j,items,status:items.length?j.status:'cancelled',cancelReason:'pack-removed'}:j;
  });
  const jobMap = new Map(jobs.map((j) => [j.id, j]));
  const hydrated = jobs.map((j) =>
    j.kind === 'course' && j.storageVersion === 1
      ? {
          ...j,
          sections: j.sections.map((s: any) => {
            const stored = jobMap.get('course-section:' + s.id);
            if (!stored || stored.courseId !== j.id)
              return { ...s, history: [] };
            const section = stored.section;
            return {
              ...section,
              history: (section.history ?? [])
                .map((h: any) => ({
                  ...h,
                  content: jobMap.get(h.contentId)?.content,
                }))
                .filter((h: any) => h.content),
            };
          }),
          chat: (j.chatIds ?? [])
            .map((id: string) => jobMap.get(id))
            .filter((x: any) => x?.courseId === j.id)
            .map((x: any) => x.message),
        }
      : j,
  );
  const projected = projectQuality({
    jobs: [...hydrated,...hydrated.filter(j=>j.kind==='session'&&j.ownerDeviceId&&j.mode==='review'&&j.status==='complete'&&j.eventIds?.length).map(j=>({id:'study-completion:'+j.id,kind:'study-completion',sessionId:j.id,title:j.title,completedAt:j.completedAt,questionIds:(j.items??[]).map((i:any)=>i.question.id)}))],
    nodes: get('node'),
    questions: get('question'),
    historicalQuestions: input.filter(r=>r.kind==='question'&&r.deleted).map(r=>r.payload).concat(jobs.filter(j=>j.kind==='historical-question').map(j=>j.question)),
    events: get('event'),
    exams: get('exam'),
    notes: get('note'),
    materials: get('material'),
    tests: [...get('test'),...hydrated.filter(j=>j.kind==='session'&&j.ownerDeviceId&&j.mode==='test'&&j.status==='complete'&&j.eventIds?.length).map(j=>({id:'watch-test:'+j.id,title:j.title,subject:j.subject??'all',sessionId:j.id,eventIds:j.eventIds,at:j.completedAt,scope:[...new Set((j.items??[]).map((i:any)=>i.question.nodeId))]}))],
    packs: get('pack'),
    settings: {
      dailyMinutes: 20,
      name: '我的学习空间',
      surprise: true,
      ...get('setting').reduce((a, b) => ({ ...a, ...b }), {}),
    },
  });
  const practiceVariants = projected.questions.filter(isAutomaticVariant);
  if (projected.jobs?.some(j => j.kind === 'curriculum')) {
    const active = createLearningEligibility(projected, { mode: 'practice' });
    const live = new Map(projected.questions.map(q => [q.id, q]));
    const answers = new Set(projected.events.map(e => JSON.stringify([e.sessionId, e.questionId])));
    projected.jobs = projected.jobs.map(j => j.kind === 'session' && j.status === 'active' && j.mode === 'review' && !j.ownerDeviceId &&
      j.scopeMode !== 'history' && Array.isArray(j.items) ? { ...j, items: (j.items as QueueItem[]).filter(({question, prerequisiteFor}) => {
        const latest = live.get(question.id);
        const eligibility = prerequisiteFor ? createLearningEligibility(projected, {mode:'prerequisite', dependentId:prerequisiteFor, sessionId:j.id}) : active;
        return answers.has(JSON.stringify([j.id, question.id])) || (!!latest && eligibility.question(latest).allowed);
      }) } : j);
  }
  return {
    ...projected,
    questions: projected.questions.filter(q => !isAutomaticVariant(q)),
    practiceVariants,
    historicalQuestions: [...(projected.historicalQuestions ?? []), ...practiceVariants],
  };
}
