import type { AnswerEvent, Exam, Node, Question, QueueItem, StudyData, Subject } from './model';
import { localDay } from './model';

export const lifecycleStates = ['active', 'prerequisite_only', 'suspended', 'archived'] as const;
export type Lifecycle = typeof lifecycleStates[number];
export const examRegimes = ['non_cumulative', 'cumulative', 'mixed', 'custom'] as const;
export type ExamRegime = typeof examRegimes[number];
export type ExamScopeRule = {
  regime: ExamRegime;
  included: string[];
  excluded: string[];
  phaseIds: string[];
};
export type TeachingPhase = {
  id: string;
  year: string;
  term: string;
  title: string;
  ended: boolean;
};
export type PackPlacement = {
  subject: Subject;
  phaseId?: string;
  examId?: string;
  containsHistory?: boolean;
};
export type CurriculumState = {
  phases: TeachingPhase[];
  current?: string;
  regime: ExamRegime;
  nodes: Record<string, { phaseId?: string; lifecycle?: Lifecycle; archivedByPhase?: string }>;
  packs: Record<string, string>;
  defaultPhaseIds?: string[];
  prerequisite: { seconds: number; questions: number };
};
export type Curriculum = CurriculumState & {
  id: string;
  kind: 'curriculum';
  subject: Subject;
  revision: string;
  undo?: CurriculumState;
  undoExam?: { id: string; before?: ExamScopeRule; after: ExamScopeRule };
};
export const curriculumId = (subject: Subject) => 'curriculum:' + subject;
export const blankCurriculum = (): CurriculumState => ({
  phases: [], regime: 'non_cumulative', nodes: {}, packs: {},
  prerequisite: { seconds: 240, questions: 2 },
});
export function subjectCurriculum(data: Pick<StudyData, 'jobs'>, subject: Subject): Curriculum | undefined {
  return data.jobs?.find(j => j.kind === 'curriculum' && j.id === curriculumId(subject) &&
    j.subject === subject && Array.isArray(j.phases) && j.nodes && j.packs);
}
type CurriculumData = Pick<StudyData, 'jobs' | 'nodes' | 'packs' | 'events' | 'settings'>;
export type LearningContext = {
  mode: 'practice' | 'today' | 'mistakes' | 'sprint' | 'assessment' | 'variant' | 'prerequisite' | 'history';
  exam?: Pick<Exam, 'subject' | 'scope' | 'scopeRule' | 'result' | 'scheduleStatus'> & { date?: string };
  scopeSnapshot?: readonly string[];
  dependentId?: string;
  sessionId?: string;
  seconds?: number;
  now?: number;
};
export type LearningEligibility = {
  allowed: boolean;
  reason: 'active' | 'history' | 'inactive' | 'excluded' | 'outside-exam' | 'exam-exception' | 'prerequisite' | 'question-quality' | 'scope-mismatch';
  phaseId?: string;
  examScope: boolean;
  exception: boolean;
  temporary: boolean;
  seconds: number;
};

/** Build indexes once per candidate pool, leaving historical records untouched. */
export function createLearningEligibility(data: CurriculumData, context: LearningContext) {
  const now = context.now ?? Date.now();
  const nodes = new Map(data.nodes.map(n => [n.id, n]));
  const configurations = new Map<Subject, Curriculum | undefined>();
  const packPhases = new Map<string, string[]>();
  const placements = new Map((data.jobs ?? []).filter(j=>j.kind==='pack-curriculum')
    .map(j=>[JSON.stringify([j.subject,j.packId]),j.phaseId as string|undefined]));
  for (const pack of data.packs) {
    for (const id of pack.nodeIds ?? []) {
      const subject = nodes.get(id)?.subject;
      if (!subject) continue;
      if (!configurations.has(subject)) configurations.set(subject, subjectCurriculum(data, subject));
      const phase = configurations.get(subject)?.packs[pack.id] ?? placements.get(JSON.stringify([subject,pack.id]));
      const phases = packPhases.get(id) ?? [];
      phases.push(phase ?? '');
      packPhases.set(id, phases);
    }
  }
  const snapshot = context.scopeSnapshot && new Set(context.scopeSnapshot);
  const exam = context.mode === 'variant' || context.mode === 'history' ? undefined : context.exam;
  const ended = !!exam?.result || (!!exam?.date && exam.date < localDay(new Date(now)));
  const included = new Set(exam?.scopeRule?.included ?? exam?.scope ?? []);
  const excluded = new Set(exam?.scopeRule?.excluded ?? []);
  const phases = new Set(exam?.scopeRule?.phaseIds ??
    (exam && !included.size ? subjectCurriculum(data, exam.subject)?.defaultPhaseIds : undefined) ?? []);
  const dependent = context.dependentId && nodes.get(context.dependentId);
  const seconds = Math.max(0, context.seconds ?? data.settings.dailyMinutes * 60);
  function state(node: Node) {
    if (!configurations.has(node.subject)) configurations.set(node.subject, subjectCurriculum(data, node.subject));
    const config = configurations.get(node.subject);
    const personal = config?.nodes[node.id];
    const memberships = personal?.phaseId ? [personal.phaseId] : packPhases.get(node.id) ?? [];
    const phaseId = memberships.find(id => id === config?.current) ??
      memberships.find(id => id === '') ??
      memberships.find(id => config?.phases.some(p => p.id === id && !p.ended)) ?? memberships[0];
    const phase = config?.phases.find(p => p.id === phaseId);
    const pinnedArchive = personal?.archivedByPhase && config?.phases.some(p => p.id === personal.archivedByPhase && p.ended);
    const lifecycle: Lifecycle = personal?.lifecycle ?? (phase?.ended || pinnedArchive ? 'archived' : 'active');
    const active = lifecycle === 'active' && (personal?.lifecycle === 'active' || !phase || phaseId === config?.current);
    return { config, lifecycle, phaseId: phaseId || undefined, active, memberships };
  }
  function nodeEligibility(node: Node): LearningEligibility {
    const { config, lifecycle, phaseId, active, memberships } = state(node);
    const result = (allowed: boolean, reason: LearningEligibility['reason'], examScope = false,
      exception = false, temporary = false): LearningEligibility => ({
      allowed, reason, phaseId, examScope, exception, temporary,
      seconds: temporary ? Math.min(seconds, config?.prerequisite.seconds ?? 0) : seconds,
    });
    if (snapshot) return snapshot.has(node.id) ? result(true, 'active', true) : result(false, 'outside-exam');
    if (exam) {
      if (exam.subject !== node.subject || exam.scheduleStatus === 'cancelled') return result(false, 'outside-exam');
      if (excluded.has(node.id)) return result(false, 'excluded');
      const regime = exam.scopeRule?.regime ?? config?.regime;
      const selectedPhase = (regime === 'cumulative' || regime === 'mixed') && memberships.some(id => phases.has(id));
      const explicitlyIncluded = included.has(node.id) || selectedPhase;
      const currentScope = active && (!config?.phases.length || phaseId === config.current ||
        config.nodes[node.id]?.lifecycle === 'active');
      const inScope = explicitlyIncluded || (exam.scopeRule
        ? regime !== 'custom' && currentScope
        : included.size ? false : regime !== 'custom' && currentScope);
      if (inScope && (active || (explicitlyIncluded && !ended))) {
        return result(true, active ? 'active' : 'exam-exception', true, !active);
      }
      if (context.mode !== 'prerequisite') return result(false, 'outside-exam', inScope);
    }
    if (context.mode === 'history') return result(true, 'history');
    if (context.mode === 'prerequisite') {
      const strongLink = dependent && (dependent.prerequisites.includes(node.id) ||
        dependent.dependencies?.some(d => d.nodeId === node.id && d.kind === 'requires' && (d.weight ?? .8) >= .8));
      const observed = strongLink && context.sessionId && data.events.some(e =>
        e.sessionId === context.sessionId && e.nodeId === dependent.id && !e.voidedBy && !e.usedHint &&
        !e.learningEvidence?.suspect && e.score < .6 &&
        !!e.targets?.some(t => t.nodeId === node.id && t.score < .6));
      const enabled = !!config?.prerequisite.questions && seconds >= 15 && (config.prerequisite.seconds ?? 0) >= 15;
      return lifecycle === 'prerequisite_only' && enabled && observed &&
        nodeEligibilityForDependent(dependent as Node)
        ? result(true, 'prerequisite', false, false, true)
        : result(false, 'inactive');
    }
    return active ? result(true, 'active') : result(false, 'inactive');
  }
  function nodeEligibilityForDependent(dependentNode: Node) {
    return createLearningEligibility(data, { ...context, mode: exam ? 'sprint' : 'practice' }).node(dependentNode).allowed;
  }
  function questionEligibility(q: Question, parent?: Node): LearningEligibility {
    const n = nodes.get(q.nodeId);
    const base = n ? nodeEligibility(n) : undefined;
    if (!n || n.subject !== q.subject || (parent && !n.skills.some(s=>s.id===q.skillId)) || q.reviewStatus === 'paused' ||
      (q.expiresAt && !(Date.parse(q.expiresAt) > now))) {
      return { ...base, allowed: false, reason: 'question-quality', examScope: false, exception: false, temporary: false, seconds };
    }
    if (!base!.allowed && parent && !included.has(n.id) && !excluded.has(n.id) &&
      state(n).lifecycle === 'prerequisite_only' &&
      (parent.prerequisites.includes(n.id) || parent.dependencies?.some(d =>
        d.nodeId === n.id && d.kind === 'requires' && (d.weight ?? .8) >= .8))) {
      // A declared prerequisite may occur inside the intact problem, but not as a standalone task.
      return { ...base!, allowed: true, reason: 'prerequisite' };
    }
    if (!base!.allowed || q.advanced?.kind !== 'multipart') return base!;
    if (q.advanced.parts.some(p => !questionEligibility(p.question, n).allowed)) {
      return { ...base!, allowed: false, reason: 'scope-mismatch' };
    }
    return base!;
  }
  return { node: nodeEligibility, question: questionEligibility, state };
}
export const getLearningEligibility = (data: CurriculumData, node: Node, context: LearningContext) =>
  createLearningEligibility(data, context).node(node);
export const eligibleQuestions = (data: CurriculumData, questions: readonly Question[], context: LearningContext) => {
  const eligibility = createLearningEligibility(data, context);
  return questions.filter(q => eligibility.question(q).allowed);
};
export const eligibleExamNodes = (data: CurriculumData, exam: NonNullable<LearningContext['exam']>, now?: number) => {
  const eligibility = createLearningEligibility(data, { mode: 'sprint', exam, now });
  return data.nodes.filter(n => eligibility.node(n).allowed);
};

export function prerequisitePractice(data: StudyData, queue: QueueItem[], index: number, event: AnswerEvent, seconds: number,
  exam?: LearningContext['exam']) {
  const current = queue[index];
  if (!current) return queue;
  if (current.prerequisiteFor) {
    if (event.score < .85 || event.usedHint) return queue;
    // Once verified, return directly to the original session.
    return queue.filter((item, i) => i <= index || item.prerequisiteFor !== current.prerequisiteFor ||
      item.question.nodeId !== current.question.nodeId);
  }
  const dependentId = current.question.nodeId;
  const config = subjectCurriculum(data, current.question.subject);
  if (!config || queue.some(i => i.prerequisiteFor) || !queue[index + 1] || event.score >= .6) return queue;
  const eligibility = createLearningEligibility(data, { mode: 'prerequisite', dependentId, sessionId: event.sessionId, seconds, exam });
  const used = new Set(queue.map(i=>i.question.id));
  let remaining = Math.min(config.prerequisite.seconds, seconds);
  const selected: QueueItem[] = [];
  for (const q of data.questions) {
    if (selected.length >= config.prerequisite.questions) break;
    if (!eligibility.question(q).temporary || used.has(q.id) || !q.verified || q.examTask) continue;
    const estimate = Math.max(15, q.expectedSeconds || 60);
    if (estimate > remaining) continue;
    remaining -= estimate;
    selected.push({question:q, priority:1, reason:'前置诊断', prerequisiteFor:dependentId});
  }
  return selected.length ? [...queue.slice(0,index+1), ...selected, ...queue.slice(index+1)] : queue;
}
