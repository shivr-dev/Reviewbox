import { createLearningEligibility } from './learning-eligibility';
import { ATTRIBUTE_NAMES, attributesFor, objective } from './learning-intelligence';
import { localDay, type AnswerEvent, type Question, type QueueItem, type StudyData } from './model';
import type { ExamSprint } from './exam-sprint';
import { directProcessEvidence, validateProcessResult } from './process-diagnosis';
import { nextIntervention } from './learning-interventions';

export const sprintMethodKey = (q: Question) => JSON.stringify([q.nodeId, q.skillId, q.type]);
export const sprintEstimate = (q: Question) =>
  Number.isFinite(q.expectedSeconds) ? Math.max(15, q.expectedSeconds) : 60;

export const isIndependentAssessment = (event: AnswerEvent) =>
  !event.voidedBy && !event.usedHint && !event.hintLevel && !event.learningEvidence?.suspect &&
  !event.learningEvidence?.timedOut && (event.source === 'test' || event.source === 'rubric') &&
  (event.learningEvidence?.assessment === 'objective' || event.learningEvidence?.assessment === 'rubric');

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\p{White_Space}\p{P}]/gu, '');
export const sprintQuestionKeys = (q: Question) => [
  'prompt:' + normalize(q.prompt),
  ...(q.variant ? ['variant:' + sprintMethodKey(q) + ':' + q.variant] : []),
  ...(q.contextId ? ['context:' + q.contextId] : []),
  ...(q.passage?.trim() ? ['passage:' + normalize(q.passage)] : []),
];
export const distinctSprintQuestion = (a: Question, b: Question) =>
  a.id !== b.id && !sprintQuestionKeys(a).some(key => sprintQuestionKeys(b).includes(key));
const distinct = distinctSprintQuestion;

export function sprintExposures(data: StudyData, ids: Iterable<string> = []) {
  const exposed = new Set(ids);
  for (const event of data.events) exposed.add(event.questionId);
  for (const job of data.jobs ?? []) {
    if (job.kind === 'assessment' && Array.isArray(job.session?.items))
      for (const item of job.session.items) exposed.add(item.question?.id);
    if (job.id?.startsWith('draft:') && job.questionId) exposed.add(job.questionId);
    if (job.kind === 'exam-sprint' && Array.isArray(job.phases))
      for (const phase of job.phases.slice(0, job.phase + 1))
        if (phase.kind !== 'recall') for (const id of phase.ids) exposed.add(id);
  }
  const keys = new Set([...data.questions, ...(data.historicalQuestions ?? [])]
    .filter(q => exposed.has(q.id)).flatMap(sprintQuestionKeys));
  return (q: Question) => exposed.has(q.id) || sprintQuestionKeys(q).some(key => keys.has(key));
}

type FormItem = { id: string; version: string };
const formItem = (q: Question): FormItem => ({id: q.id, version: q.version});
export type SprintEvaluationPair = {
  before: FormItem;
  after: FormItem;
  delayed?: FormItem;
  practice: FormItem;
  nodeId: string;
};

export function planSprintEvaluation(questions: Question[], exposed: (q: Question) => boolean,
  practiceBudget: number, beforeBudget: number, afterBudget: number,
) {
  const groups = new Map<string, Question[]>();
  for (const q of questions) {
    if (!objective(q) || !q.answer.trim() || exposed(q) || !Number.isFinite(q.difficulty)) continue;
    const key = sprintMethodKey(q);
    const group = groups.get(key) ?? [];
    group.push(q);
    groups.set(key, group);
  }
  const pairs: SprintEvaluationPair[] = [];
  const chosen: Question[] = [];
  for (const group of groups.values()) {
    const pool = group.filter(q => chosen.every(prior => distinct(prior, q)));
    for (const before of pool) {
      if (sprintEstimate(before) > beforeBudget) continue;
      const comparable = pool.filter(q => distinct(before, q) && Math.abs(q.difficulty - before.difficulty) <= 1)
        .sort((a,b) => Math.abs(a.difficulty - before.difficulty) - Math.abs(b.difficulty - before.difficulty));
      const after = comparable.find(q => sprintEstimate(q) <= afterBudget && pool.some(practice =>
        distinct(before, practice) && distinct(q, practice) && sprintEstimate(practice) <= practiceBudget));
      if (!after) continue;
      const practice = pool.find(q => distinct(before, q) && distinct(after, q) && sprintEstimate(q) <= practiceBudget)!;
      const delayed = comparable.find(q => distinct(after, q) && distinct(practice, q) && sprintEstimate(q) <= 180);
      pairs.push({before:formItem(before), after:formItem(after), delayed:delayed && formItem(delayed), practice:formItem(practice), nodeId:before.nodeId});
      chosen.push(before, after, practice, ...(delayed ? [delayed] : []));
      beforeBudget -= sprintEstimate(before);
      afterBudget -= sprintEstimate(after);
      practiceBudget -= sprintEstimate(practice);
      break;
    }
    if (pairs.length >= 4) break;
  }
  return pairs;
}

export const delayedSprintId = (sprint: ExamSprint) => sprint.id + ':retention';

export function sprintEvaluation(data: StudyData, sprint: ExamSprint, now = Date.now()) {
  const first = sprint.phases.findIndex(p => p.kind === 'baseline');
  const end = sprint.phases.findIndex(p => p.kind === 'check');
  const practiceIds = new Set(sprint.phases.flatMap((phase,index) =>
    phase.kind === 'practice' || phase.kind === 'retest' || phase.kind === 'diagnose'
      ? [sprint.id + ':phase:' + index] : []));
  const questions = new Map(data.questions.map(q => [q.id, q]));
  const events = data.events.filter(e => isIndependentAssessment(e) && !!e.answer?.trim() &&
    Number.isFinite(e.score) && Date.parse(e.occurredAt) <= now);
  const available = (item: FormItem) => {
    const q = questions.get(item.id);
    return q?.version === item.version ? q : undefined;
  };
  const recorded = (item: FormItem, sessionId: string) => available(item) && events.find(e =>
    e.questionId === item.id && e.sessionId === sessionId);
  const rows = (sprint.evaluation ?? []).map(pair => {
    const before = recorded(pair.before, sprint.id + ':phase:' + first);
    const after = recorded(pair.after, sprint.id + ':phase:' + end);
    const delayed = pair.delayed && recorded(pair.delayed, delayedSprintId(sprint));
    const target = available(pair.before);
    const practiced = before && after && target && data.events.some(e => !e.voidedBy && practiceIds.has(e.sessionId) &&
      e.nodeId === target.nodeId && e.skillId === target.skillId && e.occurredAt >= before.occurredAt &&
      e.occurredAt <= after.occurredAt && !!e.answer?.trim());
    return {pair, before, after: practiced ? after : undefined,
      delayed: practiced && after && delayed && delayed.localDay > after.localDay ? delayed : undefined};
  });
  const matched = rows.filter(row => row.before && row.after);
  const delayedMatched = matched.filter(row => row.delayed);
  return { rows, matched, delayedMatched };
}

export function sprintRetentionQuestions(data: StudyData, sprint: ExamSprint, now = Date.now()) {
  const eligibility=createLearningEligibility(data,{mode:'assessment',now});
  if (sprint.status !== 'complete' || !sprint.endedAt || localDay(new Date(sprint.endedAt)) >= localDay(new Date(now))) return [];
  const {matched} = sprintEvaluation(data, sprint, now);
  const job = (data.jobs ?? []).find(j => j.id === 'assessment:' + delayedSprintId(sprint));
  const nearby = sprintExposures(job ? {
    ...data,
    events: data.events.filter(e => e.sessionId !== delayedSprintId(sprint)),
    jobs: data.jobs?.filter(j => j.id !== job.id),
  } : data);
  return matched.flatMap(({pair}) => {
    const q = data.questions.find(q => q.id === pair.delayed?.id && q.version === pair.delayed.version);
    return q && eligibility.question(q).allowed && !nearby(q) && objective(q) && q.reviewStatus !== 'paused' &&
      (!q.expiresAt || Date.parse(q.expiresAt) > now) ? [q] : [];
  });
}

export function sprintInterventions(data: StudyData, events: AnswerEvent[], phaseIds: Set<string>) {
  const questions = new Map(data.questions.map(q => [q.id, q]));
  const evidence = new Map<string, { question: Question; attribute: string; attempts: Question[] }>();
  const add = (question: Question, attribute: string) => {
    if (!Object.hasOwn(ATTRIBUTE_NAMES, attribute)) return;
    const key = JSON.stringify([question.nodeId, attribute]);
    const group = evidence.get(key) ?? {question, attribute, attempts:[]};
    if (group.attempts.every(other => distinct(question, other))) group.attempts.push(question);
    evidence.set(key, group);
  };
  for (const e of events) {
    const q = questions.get(e.questionId);
    if (!q || !phaseIds.has(e.sessionId) || e.voidedBy || e.usedHint || e.hintLevel ||
      e.learningEvidence?.assessment !== 'objective' || !e.answer || e.score >= .4) continue;
    for (const attribute of q.cognitiveAttributes ?? []) add(q, attribute);
  }
  for (const entry of directProcessEvidence(data)) {
    const q = questions.get(entry.questionId);
    if (!q || q.version !== entry.questionVersion || !phaseIds.has(entry.sessionId)) continue;
    try {
      const result = validateProcessResult(entry.result, entry.steps);
      if (result.attribute) add(q, result.attribute);
    } catch {
      // Older or invalid diagnostics remain in the notebook without driving scheduling.
    }
  }
  return [...evidence.values()].filter(group => group.attempts.length >= 2);
}

export function isolatesSprintAttribute(q: Question, node: StudyData['nodes'][number] | undefined,
  hypothesis: ReturnType<typeof sprintInterventions>[number],
) {
  const attributes = attributesFor(q, node);
  return q.nodeId === hypothesis.question.nodeId && distinct(q, hypothesis.question) &&
    attributes.includes(hypothesis.attribute) && attributes.length === 1;
}

export function adaptPracticeIntervention(data: StudyData, items: QueueItem[], index: number, event: AnswerEvent) {
  if (event.score >= .6 && !items[index]?.intervention) return items;
  if (items.some(item => item.remediationId || item.verificationOf || item.reason === '课程间隔验证')) return items;
  const target = data.nodes.find(n => n.id === event.nodeId);
  if (!target) return items;
  const evidence = data.events.filter(e => e.nodeId === event.nodeId && e.sessionId === event.sessionId);
  const hypotheses = sprintInterventions(data, evidence, new Set([event.sessionId]));
  const candidates = items.slice(index + 1);
  const safe = sprintExposures(data, items.slice(0,index+1).map(i=>i.question.id));
  for (const hypothesis of hypotheses) {
    const steps = items.slice(0, index+1).flatMap(item => item.question.nodeId === event.nodeId &&
      item.intervention?.attribute === hypothesis.attribute ? [{
        phase:{...item.intervention, kind:'practice' as const, intervention:item.intervention.kind,
          ids:[item.question.id], seconds:item.question.expectedSeconds},
        event:evidence.find(e => e.questionId === item.question.id),
      }] : []);
    const kind = nextIntervention(steps);
    if (!kind) continue;
    const chosen = candidates.find(item => !item.intervention && !item.scaffold && !safe(item.question) &&
      isolatesSprintAttribute(item.question, target, hypothesis) &&
      (kind !== 'teach' || item.question.verified && !!item.question.explanation.trim()));
    if (chosen) return [...items.slice(0,index+1), {...chosen, intervention:{kind,attribute:hypothesis.attribute}},
      ...candidates.filter(item => item !== chosen)];
  }
  return items;
}
