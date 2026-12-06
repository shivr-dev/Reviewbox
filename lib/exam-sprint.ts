import { createLearningEligibility, eligibleExamNodes, eligibleQuestions, prerequisitePractice, subjectCurriculum, type LearningContext } from './learning-eligibility';
import { buildQueue, computeMastery, nodeMastery } from './engine';
import { examFeedback, validExamDate, validResult } from './exam-outcomes';
import { dependencyLinks } from './learning-evidence';
import { attributesFor, objective, reusable } from './learning-intelligence';
import { isExamScheduled, keyOf, localDay, type AnswerEvent, type Exam, type Mastery, type Question, type QueueItem, type StudyData } from './model';
import { policyFor } from './policy-config';
import { weaveAutomaticVariants } from './automatic-variants';
import { nextIntervention, type SprintIntervention } from './learning-interventions';
import { analyseExamAlignment, examSourcesId } from './exam-alignment';
import {
  distinctSprintQuestion, isIndependentAssessment, isolatesSprintAttribute, planSprintEvaluation,
  sprintEstimate, sprintExposures, sprintInterventions, sprintMethodKey, type SprintEvaluationPair,
} from './sprint-evidence';

export const SPRINT_TIMES = [15, 30, 60, 90, 120, 180] as const;
export const LAST_LOOK_TIMES = [3, 5, 10, 15] as const;
export const SPRINT_GOALS = ['consolidate', 'weakness', 'check', 'review'] as const;
export type SprintGoal = typeof SPRINT_GOALS[number];
export type SprintPhase = { kind: 'recall' | 'baseline' | 'diagnose' | 'practice' | 'retest' | 'check'; seconds: number; ids: string[]; investigation?: string; intervention?: SprintIntervention;
  prerequisite?: { dependentId:string; evidenceSessionId:string } };
export type SprintPlan = {
  examId: string;
  examTitle: string;
  subject: Exam['subject'];
  scope: string[];
  minutes: number;
  goal: SprintGoal;
  adaptive?: true;
  evaluation?: SprintEvaluationPair[];
  phases: SprintPhase[];
};
export type ExamSprint = SprintPlan & {
  id: string;
  kind: 'exam-sprint';
  status: 'running' | 'paused' | 'complete';
  startedAt: string;
  endedAt?: string;
  phase: number;
  budgetUsedMs: number;
  budgetLimitMs?: number;
  lastTick?: number;
  timerOwner?: string;
};

export const sprintPhaseId = (sprint: ExamSprint, phase = sprint.phase) =>
  sprint.id + ':phase:' + phase;
export const sprintBudgetMs = (s: ExamSprint) => s.budgetLimitMs ?? s.minutes * 60_000;
export const sprintTimeLeft = (s: ExamSprint, now = Date.now()) =>
  Math.max(0, sprintBudgetMs(s) - s.budgetUsedMs - (
    s.status === 'running' && s.lastTick !== undefined
      ? Math.min(6000, Math.max(0, now - s.lastTick)) : 0
  ));

export function upcomingSchoolExams(data: StudyData, now = Date.now()) {
  const today = localDay(new Date(now));
  const horizon = new Date(now);
  horizon.setDate(horizon.getDate() + 30);
  return data.exams.filter((e) => isExamScheduled(e) && !e.simulation &&
    validExamDate(e.date) && e.date >= today && !validResult(e.result) &&
    e.date <= localDay(horizon)).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

export const sprintJobs = (data: StudyData): ExamSprint[] =>
  (data.jobs ?? []).filter((j): j is ExamSprint => j.kind === 'exam-sprint' &&
    Array.isArray(j.phases) && ['running', 'paused', 'complete'].includes(j.status))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));

export const expectedSprintSeconds = (item: QueueItem) => sprintEstimate(item.question);

export function planExamSprint(data: StudyData, exam: Exam, minutes: number, goal: SprintGoal,
  selected?: string[], now = Date.now(),
): SprintPlan | null {
  if (!upcomingSchoolExams(data, now).some(e => e.id === exam.id) ||
      !Number.isInteger(minutes) || minutes < 5 || minutes > 180 || !SPRINT_GOALS.includes(goal)) return null;
  const examContext: LearningContext = {mode:'sprint', exam, now};
  const managed = !!exam.scopeRule || !!subjectCurriculum(data, exam.subject);
  const scope = eligibleExamNodes(data, exam, now).filter(n => !selected || selected.includes(n.id)).map(n => n.id);
  if (!scope.length) return null;
  const states = computeMastery(data.nodes, data.events, policyFor(data));
  const byId = new Map(data.nodes.map(n => [n.id,n]));
  const required = new Map<string, string[]>();
  const missing = (id: string) => {
    const node = byId.get(id);
    return !managed && node ? dependencyLinks(node).filter(d => d.kind === 'requires' && d.weight >= .8)
      .filter(d => {
        const pre = byId.get(d.nodeId);
        return !pre || (nodeMastery(pre, states) ?? 0) < .45;
      }).map(d => d.nodeId) : [];
  };
  const visit = (id: string) => {
    if (required.has(id)) return;
    const links = missing(id);
    required.set(id, links);
    links.forEach(visit);
  };
  scope.forEach(visit);
  const focus = new Set([...scope, ...required.keys()]);
  if (minutes >= 15) {
    const total = minutes * 60;
    const candidates = sprintQuestions(data, scope, now, examContext).filter(q => !required.get(q.nodeId)?.length);
    const evaluation = planSprintEvaluation(candidates, sprintExposures(data),
      total * .45, Math.min(480, total * .15), Math.min(600, total * .25));
    const plan = { examId: exam.id, examTitle: exam.title, subject: exam.subject, scope, minutes, goal, adaptive: true,
      evaluation: evaluation.length ? evaluation : undefined } as const;
    const ids = evaluation.map(pair => pair.before.id);
    const selectedIds = new Set(ids);
    const seconds = candidates.filter(q => selectedIds.has(q.id)).reduce((sum,q) => sum + sprintEstimate(q), 0);
    const baseline: SprintPhase[] = ids.length ? [{kind:'baseline', ids, seconds}] : [];
    const phases = [...baseline, ...adaptivePhases(data, plan, baseline, total - seconds, now, required, states)];
    return phases.length ? { ...plan, phases } : null;
  }
  const feedback = data.exams
    .filter(e => e.id !== exam.id && e.subject === exam.subject && e.date <= exam.date && validResult(e.result))
    .sort((a, b) => b.date.localeCompare(a.date))[0]?.review;
  const feedbackNodes = new Set(feedback?.nodeIds ?? []);
  const total = minutes * 60;
  const recent = new Set(data.events.filter(e => e.localDay === localDay(new Date(now))).map(e => e.questionId));
  const queue = buildQueue({
    ...data,
    settings: { ...data.settings, dailyMinutes: minutes },
    questions: data.questions.filter(q => focus.has(q.nodeId) && !recent.has(q.id) && !q.examTask),
  }, { scope: [...focus], practice: true, limit: 60, now, eligibility: managed ? examContext : undefined });
  const prerequisites = queue.filter(i => !scope.includes(i.question.nodeId));
  const direct = queue.filter(i => scope.includes(i.question.nodeId));
  // A missing prerequisite can be reinforced in practice. It does not qualify its
  // dependent question for independent checking until there is real evidence.
  const eligibleCheck = direct.filter(i => objective(i.question) && !(required.get(i.question.nodeId)?.length));
  const blockedRecall = [...required.values()].flat().filter(id => byId.get(id)?.description.trim());
  const recallIds = [...new Set([
    ...blockedRecall,
    ...direct.map(i => i.question.nodeId),
    ...scope,
  ])].filter(id => byId.get(id)?.description.trim()).slice(0, minutes < 15 ? 2 : 4);
  const recallSeconds = recallIds.length ? Math.min(total * .15, recallIds.length * 45) : 0;
  const summarySeconds = Math.min(120, Math.round(total * .08));
  const taskBudget = Math.floor(total - recallSeconds - summarySeconds);
  const checkShare = goal === 'check' ? .72 : goal === 'weakness' ? .2 : .32;
  const seen = new Set<string>();
  function pick(items: QueueItem[], budget: number) {
    let seconds = 0;
    const ids: string[] = [];
    const usedNodes = new Set<string>();
    const ordered = [...items];
    while (ordered.length) {
      const freshIndex = ordered.findIndex(i => !usedNodes.has(i.question.nodeId));
      const [item] = ordered.splice(freshIndex === -1 ? 0 : freshIndex, 1);
      const estimated = expectedSprintSeconds(item);
      if (seen.has(item.question.id) || seconds + estimated > budget) continue;
      usedNodes.add(item.question.nodeId);
      seen.add(item.question.id);
      ids.push(item.question.id);
      seconds += estimated;
    }
    return { ids, seconds };
  }
  const firstDependent = direct.find(i => !(required.get(i.question.nodeId)?.length));
  const examPractice = direct.filter(i => !(required.get(i.question.nodeId)?.length));
  const neededIds = new Set([...required.values()].flat());
  const prep = queue.filter(i => neededIds.has(i.question.nodeId));
  const practiceItems = [...prep, ...prerequisites, ...examPractice].sort((a,b) =>
    Number(neededIds.has(b.question.nodeId)) - Number(neededIds.has(a.question.nodeId)) ||
    Number(feedbackNodes.has(b.question.nodeId)) - Number(feedbackNodes.has(a.question.nodeId)));
  const reserve = goal !== 'check' && firstDependent && eligibleCheck.length <= 1;
  const check = reserve ? {ids: [], seconds: 0} : pick(eligibleCheck, Math.floor(taskBudget * checkShare));
  const practice = pick(practiceItems, taskBudget - check.seconds);
  if (!practice.ids.length && !check.ids.length) return null;
  const phases: SprintPhase[] = [];
  if (recallIds.length) phases.push({ kind: 'recall', ids: recallIds, seconds: Math.round(recallSeconds) });
  if (practice.ids.length) phases.push({ kind: 'practice', ...practice });
  if (check.ids.length) phases.push({ kind: 'check', ...check });
  return { examId: exam.id, examTitle: exam.title, subject: exam.subject, scope, minutes, goal, phases };
}

export function sprintSummary(data: StudyData, sprint: ExamSprint) {
  const phases = new Set(sprint.phases.map((_, index) => sprintPhaseId(sprint, index)));
  const answers = data.events.filter(e => !e.voidedBy && phases.has(e.sessionId));
  return {
    answers,
    nodeIds: [...new Set(answers.filter(e => e.learningEvidence?.sprintAssessment !== 'baseline').map(e => e.nodeId))],
    effectiveMs: answers.reduce((total, e) => total + Math.max(0, e.activeThinkMs || 0), 0),
    elapsedMs: sprint.endedAt ? Math.max(0, Date.parse(sprint.endedAt) - Date.parse(sprint.startedAt)) : 0,
    needsReview: [...latestAnswers(answers).values()].filter(e => e.score < .85),
  };
}

export function sprintQuestions(data: StudyData, scope: readonly string[], now = Date.now(), context?: LearningContext) {
  const ids = new Set(scope);
  return eligibleQuestions(data, data.questions, context ?? {mode:'sprint', scopeSnapshot:scope, now})
    .filter(q => ids.has(q.nodeId) && !q.examTask && reusable(q, now));
}

export function examScope(data: StudyData, exam: NonNullable<LearningContext['exam']>) {
  return eligibleExamNodes(data, exam).map(n => n.id);
}

const methodKey = sprintMethodKey;
const estimate = sprintEstimate;
const weak = (event?: AnswerEvent) => !!event && (event.score < .85 || event.outcome !== 'correct');

function latestAnswers(events: AnswerEvent[], key = (event: AnswerEvent) => event.questionId) {
  const latest = new Map<string, AnswerEvent>();
  for (const event of events) {
    const id = key(event);
    if (!event.voidedBy && (!latest.has(id) || latest.get(id)!.occurredAt <= event.occurredAt)) latest.set(id, event);
  }
  return latest;
}

export function buildLastLook(data: StudyData, scope: readonly string[], minutes: number, now = Date.now(), exam?: LearningContext['exam']) {
  type Card = { id: string; nodeId: string; kind: 'miss' | 'formula' | 'topic'; text: string; prompt?: string };
  const admission = createLearningEligibility(data, {mode:'sprint',exam,now});
  const allowed = new Set(data.nodes.filter(n=>admission.node(n).allowed).map(n=>n.id));
  scope = scope.filter(id=>allowed.has(id));
  const questions = sprintQuestions(data, scope, now, {mode:'sprint',exam,now});
  const latest = latestAnswers(data.events.filter(e => Date.parse(e.occurredAt) <= now));
  const nodes = new Map(data.nodes.map(n => [n.id, n]));
  const mistakes = questions.filter(q => weak(latest.get(q.id)))
    .sort((a, b) => latest.get(b.id)!.occurredAt.localeCompare(latest.get(a.id)!.occurredAt));
  const questionCard = (q: Question, kind: 'miss' | 'formula'): Card => ({
    id: q.id, nodeId: q.nodeId, kind, prompt: q.prompt,
    text: kind === 'formula' ? q.answer.trim() : q.explanation.trim() || q.solution?.join('\n') || q.answer.trim(),
  });
  const candidates: Card[] = [
    ...mistakes.map(q => questionCard(q, 'miss')),
    ...questions.filter(q => q.memoryFamily === 'formula').map(q => questionCard(q, 'formula')),
    ...scope.map(id => ({id: 'topic:' + id, nodeId: id, kind: 'topic' as const, text: nodes.get(id)?.description?.trim() ?? ''})),
  ];
  const cards: Card[] = [];
  const used = new Set<string>();
  const reviewed = new Set<string>();
  let budget = minutes * 60;
  for (const diverse of [true, false]) {
    for (const card of candidates) {
      const group = card.kind + ':' + card.nodeId;
      const seconds = clamp(Math.ceil((card.text.length + (card.prompt?.length ?? 0)) / 6) + 12, 22, 90);
      if (!card.text || used.has(card.id) || (diverse && reviewed.has(group)) || budget < seconds) continue;
      cards.push(card);
      used.add(card.id);
      reviewed.add(group);
      budget -= seconds;
    }
  }
  return cards;
}

export function sprintCoverage(questions: Question[], events: AnswerEvent[]) {
  const methods = new Map<string, Question>();
  const byId = new Map(questions.map(q => [q.id, q]));
  for (const question of questions) methods.set(methodKey(question), question);
  const relevant = events.filter(e => byId.has(e.questionId));
  const key = (event: AnswerEvent) => methodKey(byId.get(event.questionId)!);
  const recent = latestAnswers(relevant, key);
  const mistakes = latestAnswers(relevant.filter(e => weak(e)), key);
  const seen = new Set<string>();
  const checks: AnswerEvent[] = [];
  for (const event of relevant.filter(e => !e.voidedBy).sort((a,b) => a.occurredAt.localeCompare(b.occurredAt))) {
    if (!seen.has(event.questionId) && event.learningEvidence?.sprintAssessment !== 'baseline' &&
      isIndependentAssessment(event)) checks.push(event);
    seen.add(event.questionId);
  }
  const verified = latestAnswers(checks, key);
  return [...methods].map(([id, question]) => {
    const last = recent.get(id);
    const check = verified.get(id);
    const mistake = mistakes.get(id);
    const status = !last ? 'unseen' : weak(last) ? 'weak'
      : check && !weak(check) && (!mistake || mistake.occurredAt < check.occurredAt)
        ? 'verified' : 'practiced';
    return { id, question, status } as const;
  });
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

// A relative ranking. Without paired exam evidence this cannot estimate score gains.
export function sprintReviewValue({ examWeight, mastery, recentMiss, difficulty, seconds, feedback = 0 }: {
  examWeight: number; mastery?: number; recentMiss: boolean; difficulty: number; seconds: number; feedback?: number;
}) {
  const level = Number.isFinite(mastery) ? clamp(mastery!, 0, 1) : .45;
  const problem = Number.isFinite(difficulty) ? clamp((difficulty - 1) / 4, 0, 1) : .5;
  const risk = clamp(1 - level + (recentMiss ? .23 : 0) + feedback, .05, 1);
  const improvability = clamp(1 - Math.max(0, problem - level) * .8, .35, 1);
  const weight = .3 + .7 * (Number.isFinite(examWeight) ? clamp(examWeight, 0, 1) : .5);
  return weight * risk * improvability / (Math.max(25, seconds) / 60);
}

function adaptivePhases(data: StudyData, plan: Pick<SprintPlan, 'examId' | 'scope' | 'goal' | 'subject' | 'evaluation'> & {id?: string},
  completed: SprintPhase[], secondsLeft: number, now: number, prerequisites: Map<string, string[]>,
  mastery: Record<string, Mastery>,
): SprintPhase[] {
  const scope = new Set(plan.scope);
  const exam = data.exams.find(e => e.id === plan.examId);
  const managed = !!exam?.scopeRule || !!subjectCurriculum(data, plan.subject);
  const candidates = sprintQuestions(data, [...scope, ...prerequisites.keys()], now, managed ? {mode:'sprint', exam, now} : undefined);
  const alignment = data.jobs?.find(j => j.kind === 'exam-alignment' && j.id === examSourcesId(plan.examId));
  const aligned = new Set(exam && alignment?.sources
    ? analyseExamAlignment(data, exam, alignment.sources, alignment.packId, now).rows
      .filter(row => row.method).flatMap(row => row.questionIds) : []);
  const byId = new Map(candidates.map(q => [q.id, q]));
  const events = data.events.filter(e => byId.has(e.questionId));
  const latest = latestAnswers(events);
  const methods = latestAnswers(events, e => methodKey(byId.get(e.questionId)!));
  const used = new Set(completed.flatMap(p => p.ids));
  const exposed = sprintExposures(data, used);
  const pairedChecks = new Set(plan.evaluation?.map(pair => pair.after.id));
  const practiceAnchors = new Set(plan.evaluation?.map(pair => pair.practice.id));
  const reservedQuestions = (plan.evaluation ?? []).flatMap(({after, delayed}) =>
    [byId.get(after.id), delayed && byId.get(delayed.id)].filter((q): q is Question => !!q));
  const phaseIds = new Set(plan.id ? completed.map((_, index) => plan.id + ':phase:' + index) : []);
  const hypotheses = sprintInterventions(data, events, phaseIds);
  const learningPhaseIds = new Set(plan.id ? completed.flatMap((phase,index) =>
    ['practice','diagnose','retest'].includes(phase.kind) ? [plan.id + ':phase:' + index] : []) : []);
  const studied = new Set(events.filter(e => !e.voidedBy && learningPhaseIds.has(e.sessionId)).map(e => e.questionId));
  const nodes = new Map(data.nodes.map(n => [n.id, n]));
  const investigate = new Map<string, { attribute: string; kind: SprintIntervention }>();
  const completedEvidence = completed.flatMap((phase, index) => {
    const question = byId.get(phase.ids[0]);
    if (!phase.investigation || !question) return [];
    const sessionId = plan.id + ':phase:' + index;
    const event = events.find(e => e.questionId === question.id && e.sessionId === sessionId && !e.voidedBy);
    return [{phase, event, nodeId:question.nodeId}];
  });
  const retried = new Set(completed.filter(p => p.kind === 'retest').flatMap(p => p.ids));
  const ready = (q: Question) => !(prerequisites.get(q.nodeId)?.length);
  const direct = candidates.filter(q => scope.has(q.nodeId) && ready(q));
  const localToday = localDay(new Date(now));
  const revisit = direct.filter(q => {
    const last = latest.get(q.id);
    return last?.localDay === localToday && weak(last) && !retried.has(q.id) &&
      reservedQuestions.every(reserved => distinctSprintQuestion(q, reserved));
  });
  const fresh = (q: Question) => !used.has(q.id) && latest.get(q.id)?.localDay !== localToday;
  const practicePool = candidates.filter(q => ready(q) && fresh(q) &&
    reservedQuestions.every(reserved => distinctSprintQuestion(q, reserved)));
  for (const question of practicePool) {
    if (exposed(question)) continue;
    const hypothesis = hypotheses.find(h => isolatesSprintAttribute(question, nodes.get(question.nodeId), h));
    if (!hypothesis) continue;
    const history = completedEvidence.filter(h => h.nodeId === question.nodeId && h.phase.investigation === hypothesis.attribute);
    const kind = nextIntervention(history);
    if (kind && (kind !== 'teach' || question.verified && !!question.explanation.trim()))
      investigate.set(question.id, { attribute: hypothesis.attribute, kind });
  }
  const nodeWeights = new Map([...prerequisites.keys()].map(id => {
    const node = nodes.get(id);
    const feedback = examFeedback(data, plan.subject, id, now);
    const review = feedback?.exam.review;
    return [id, {weight: node?.examWeight ?? .5, boost: feedback?.boost ?? 0,
      causes: review?.followUp && review.nodeIds.includes(id) ? review.causes : []}];
  }));
  const values = new Map(candidates.map(q => {
    const state = mastery[keyOf(q.nodeId, q.skillId)];
    const evidence = methods.get(methodKey(q));
    const {weight, boost, causes} = nodeWeights.get(q.nodeId) ?? {weight: .5, boost: 0, causes: []};
    const attrs = causes.length ? attributesFor(q, nodes.get(q.nodeId)) : [];
    const addressesFeedback = (causes.includes('calculation') && attrs.includes('calculation')) ||
      (causes.includes('reading') && attrs.includes('evidence')) ||
      (causes.includes('concept') && attrs.some(a => a === 'causal' || a === 'application'));
    const value = sprintReviewValue({
      examWeight: weight, mastery: state?.attemptCount ? state.mastery : undefined,
      recentMiss: weak(evidence), difficulty: q.difficulty, seconds: estimate(q),
      feedback: boost + (addressesFeedback ? .1 : 0) + (aligned.has(q.id) ? .12 : 0),
    });
    const goalWeight = plan.goal === 'weakness' && weak(evidence) ? 1.35 :
      plan.goal === 'consolidate' && q.difficulty <= 2 ? 1.25 : 1;
    return [q.id, value * goalWeight];
  }));
  const take = (kind: SprintPhase['kind'], questions: Question[], budget: number, cap = Infinity) => {
    const phase: SprintPhase = {kind, ids: [], seconds: 0};
    const covered = new Set<string>();
    const ordered = [...questions].sort((a, b) =>
      (kind === 'check' ? Number(pairedChecks.has(b.id)) - Number(pairedChecks.has(a.id)) : 0) ||
      (kind === 'check' ? Number(!!b.transferFrom && studied.has(b.transferFrom)) -
        Number(!!a.transferFrom && studied.has(a.transferFrom)) : 0) ||
      (kind === 'practice' ? Number(investigate.has(b.id)) - Number(investigate.has(a.id)) ||
        Number(practiceAnchors.has(b.id)) - Number(practiceAnchors.has(a.id)) : 0) ||
      Number(scope.has(a.nodeId)) - Number(scope.has(b.nodeId)) ||
      values.get(b.id)! - values.get(a.id)! || estimate(a) - estimate(b));
    for (const diverse of [true, false]) {
      for (const question of ordered) {
        const cost = estimate(question);
        const key = methodKey(question);
        if (phase.ids.length >= cap || phase.ids.includes(question.id) ||
            (kind !== 'retest' && used.has(question.id)) ||
            (diverse && covered.has(key)) || phase.seconds + cost > budget ||
            (kind === 'check' && phase.ids.some(id => !distinctSprintQuestion(question, byId.get(id)!)))) continue;
        phase.ids.push(question.id);
        used.add(question.id);
        covered.add(key);
        phase.seconds += cost;
      }
    }
    return phase;
  };
  const available = Math.max(0, Math.floor(secondsLeft - Math.min(180, secondsLeft * .08)));
  const holdForPractice = new Map<string, string>();
  for (const question of practicePool) {
    const key = methodKey(question);
    if (completed.length && weak(methods.get(key)) && !holdForPractice.has(key)) {
      holdForPractice.set(key, question.id);
    }
  }
  const checkPool = direct.filter(q =>
    (objective(q) || q.type === 'subjective' && q.answer.trim()) &&
    !exposed(q) && (pairedChecks.has(q.id) || (!practiceAnchors.has(q.id) && holdForPractice.get(methodKey(q)) !== q.id &&
      reservedQuestions.every(reserved => distinctSprintQuestion(q, reserved)))));
  const diagnosticPool = direct.filter(q => !methods.has(methodKey(q)) && !exposed(q));
  const reservedForCheck = pairedChecks.size || checkPool.length > 1 || plan.goal === 'check' || !practicePool.length;
  const checkCap = plan.goal === 'check' ? 10 : Math.max(pairedChecks.size, Math.min(10, Math.ceil(checkPool.length * .4)));
  const pairedSeconds = checkPool.filter(q => pairedChecks.has(q.id)).reduce((sum,q) => sum + estimate(q), 0);
  const check = take('check', reservedForCheck ? checkPool : [],
    Math.min(available, Math.max(pairedSeconds, available * (plan.goal === 'check' ? .65 : .24))), checkCap);
  const afterCheck = available - check.seconds;
  const diagnose = take('diagnose', completed.length ? [] : diagnosticPool, Math.min(480, afterCheck * .28), 6);
  const retest = take('retest', revisit.filter(q => !used.has(q.id) || completed.some(p => p.ids.includes(q.id))),
    Math.min(720, (afterCheck - diagnose.seconds) * (practicePool.some(q => !used.has(q.id)) ? .28 : 1)), 8);
  const phases = [diagnose];
  let budget = afterCheck - diagnose.seconds - retest.seconds;
  while (budget >= 15) {
    const groupBudget = Math.min(900, budget);
    const probes = practicePool.filter(q => !used.has(q.id) && investigate.has(q.id) && estimate(q) <= groupBudget);
    const phase = take('practice', probes.length ? probes : practicePool, groupBudget, probes.length ? 1 : 8);
    if (!phase.ids.length) break;
    if (plan.goal !== 'check' && !probes.length && phase.ids.length < 8) {
      const original = phase.ids.map(id => ({ question: byId.get(id)!, reason: '', priority: 0 }));
      const enriched = weaveAutomaticVariants(data, original, {
        now, max: 1, seconds: groupBudget - phase.seconds, estimate,
        allowed: q => !used.has(q.id) && reservedQuestions.every(reserved => distinctSprintQuestion(q, reserved)),
      });
      for (const {question} of enriched) {
        if (used.has(question.id)) continue;
        used.add(question.id);
        phase.seconds += estimate(question);
      }
      phase.ids = enriched.map(({question}) => question.id);
    }
    const directive = investigate.get(phase.ids[0]);
    phase.investigation = directive?.attribute;
    phase.intervention = directive?.kind;
    if (phase.investigation) {
      const node = byId.get(phase.ids[0])?.nodeId;
      for (const [id, directive] of investigate)
        if (directive.attribute === phase.investigation && byId.get(id)?.nodeId === node) investigate.delete(id);
    }
    phases.push(phase);
    budget -= phase.seconds;
  }
  // One same-day retest can revisit a question from an earlier group.
  return [...phases, retest, check].filter(phase => phase.ids.length);
}

export function replanExamSprint(data: StudyData, sprint: ExamSprint, secondsLeft: number, now: number) {
  const completed = sprint.phases.slice(0, sprint.phase + 1);
  if (!sprint.adaptive || completed.at(-1)?.kind === 'check') return sprint.phases;
  const exam = data.exams.find(e => e.id === sprint.examId);
  const managed = !!exam?.scopeRule || !!subjectCurriculum(data, sprint.subject);
  const mastery = computeMastery(data.nodes, data.events, policyFor(data));
  const nodes = new Map(data.nodes.map(n => [n.id, n]));
  const prerequisites = new Map<string, string[]>();
  function visit(id: string) {
    if (prerequisites.has(id)) return;
    const node = nodes.get(id);
    const missing = !managed && node ? dependencyLinks(node).filter(link => {
      const before = nodes.get(link.nodeId);
      return link.kind === 'requires' && link.weight >= .8 && (!before || (nodeMastery(before, mastery) ?? 0) < .45);
    }).map(link => link.nodeId) : [];
    prerequisites.set(id, missing);
    missing.forEach(visit);
  }
  sprint.scope.forEach(visit);
  const remaining=adaptivePhases(data,sprint,completed,secondsLeft,now,prerequisites,mastery);
  if (managed && remaining.length && !completed.some(p=>p.prerequisite)) {
    const sessionId=sprintPhaseId(sprint);
    const byId=new Map(data.questions.map(q=>[q.id,q]));
    const next=remaining.flatMap(p=>p.ids).map(id=>byId.get(id)).find(Boolean);
    for (const event of data.events.filter(e=>e.sessionId===sessionId&&e.targets?.some(t=>t.nodeId&&t.score<.6))) {
      const question=byId.get(event.questionId);
      if (!question || !next) continue;
      const queue=[question,next].map(question=>({question,reason:'前置诊断',priority:1}));
      const selected=prerequisitePractice(data,queue,0,event,Math.max(0,secondsLeft-estimate(next)),exam).slice(1,-1);
      if (!selected.length) continue;
      const seconds=selected.reduce((sum,item)=>sum+estimate(item.question),0);
      if (seconds+estimate(next)>secondsLeft) continue;
      const phase:SprintPhase={kind:'practice',seconds,ids:selected.map(item=>item.question.id),
        prerequisite:{dependentId:event.nodeId,evidenceSessionId:sessionId}};
      const revised=adaptivePhases(data,sprint,[...completed,phase],secondsLeft-seconds,now,prerequisites,mastery);
      if (revised.length) return [...completed,phase,...revised];
    }
  }
  return [...completed,...remaining];
}
