import { buildQueue, computeMastery, nodeMastery } from './engine';
import { validExamDate, validResult } from './exam-outcomes';
import { dependencyLinks } from './learning-evidence';
import { objective, reusable } from './learning-intelligence';
import { isExamScheduled, localDay, type AnswerEvent, type Exam, type Question, type QueueItem, type StudyData } from './model';
import { policyFor } from './policy-config';

export const SPRINT_TIMES = [15, 30, 60, 90, 120, 180] as const;
export const SPRINT_GOALS = ['consolidate', 'weakness', 'check', 'review'] as const;
export type SprintGoal = typeof SPRINT_GOALS[number];
export type SprintPhase = { kind: 'recall' | 'diagnose' | 'practice' | 'retest' | 'check'; seconds: number; ids: string[] };
export type SprintPlan = {
  examId: string;
  examTitle: string;
  subject: Exam['subject'];
  scope: string[];
  minutes: number;
  goal: SprintGoal;
  adaptive?: true;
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
  lastTick?: number;
  timerOwner?: string;
};

export const sprintPhaseId = (sprint: ExamSprint, phase = sprint.phase) =>
  sprint.id + ':phase:' + phase;
export const sprintTimeLeft = (s: ExamSprint, now = Date.now()) =>
  Math.max(0, s.minutes * 60_000 - s.budgetUsedMs - (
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

export const expectedSprintSeconds = (item: QueueItem) =>
  Number.isFinite(item.question.expectedSeconds) ? Math.max(15, item.question.expectedSeconds) : 60;

export function planExamSprint(data: StudyData, exam: Exam, minutes: number, goal: SprintGoal,
  selected?: string[], now = Date.now(),
): SprintPlan | null {
  if (!upcomingSchoolExams(data, now).some(e => e.id === exam.id) ||
      !Number.isInteger(minutes) || minutes < 5 || minutes > 180 || !SPRINT_GOALS.includes(goal)) return null;
  const nodes = data.nodes.filter(n => n.subject === exam.subject);
  const scope = nodes.filter(n => (!exam.scope.length || exam.scope.includes(n.id)) &&
    (!selected || selected.includes(n.id))).map(n => n.id);
  if (!scope.length) return null;
  const states = computeMastery(data.nodes, data.events, policyFor(data));
  const byId = new Map(data.nodes.map(n => [n.id,n]));
  const required = new Map<string, string[]>();
  const missing = (id: string) => {
    const node = byId.get(id);
    return node ? dependencyLinks(node).filter(d => d.kind === 'requires' && d.weight >= .8)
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
    const plan = { examId: exam.id, examTitle: exam.title, subject: exam.subject, scope, minutes, goal, adaptive: true } as const;
    const phases = adaptivePhases(data, plan, [], minutes * 60, now, required);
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
  }, { scope: [...focus], practice: true, limit: 60, now });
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
    nodeIds: [...new Set(answers.map(e => e.nodeId))],
    effectiveMs: answers.reduce((total, e) => total + Math.max(0, e.activeThinkMs || 0), 0),
    elapsedMs: sprint.endedAt ? Math.max(0, Date.parse(sprint.endedAt) - Date.parse(sprint.startedAt)) : 0,
    needsReview: [...latestAnswers(answers).values()].filter(e => e.score < .85),
  };
}

export function sprintQuestions(data: StudyData, scope: readonly string[], now = Date.now()) {
  const ids = new Set(scope);
  return data.questions.filter(q => ids.has(q.nodeId) && !q.examTask && reusable(q, now));
}

const methodKey = (q: Question) => JSON.stringify([q.nodeId, q.skillId, q.type]);
const estimate = (q: Question) => expectedSprintSeconds({question: q, priority: 0, reason: ''});
const weak = (event?: AnswerEvent) => !!event && (event.score < .85 || event.outcome !== 'correct');
const independent = (event: AnswerEvent) => !event.usedHint && !event.hintLevel &&
  !event.learningEvidence?.suspect && (event.source === 'test' || event.source === 'rubric') &&
  (event.learningEvidence?.assessment === 'objective' || event.learningEvidence?.assessment === 'rubric');

function latestAnswers(events: AnswerEvent[], key = (event: AnswerEvent) => event.questionId) {
  const latest = new Map<string, AnswerEvent>();
  for (const event of events) {
    const id = key(event);
    if (!event.voidedBy && (!latest.has(id) || latest.get(id)!.occurredAt <= event.occurredAt)) latest.set(id, event);
  }
  return latest;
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
    if (!seen.has(event.questionId) && independent(event)) checks.push(event);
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

function adaptivePhases(data: StudyData, plan: Pick<SprintPlan, 'scope' | 'goal'>,
  completed: SprintPhase[], secondsLeft: number, now: number, prerequisites: Map<string, string[]>,
): SprintPhase[] {
  const scope = new Set(plan.scope);
  const candidates = sprintQuestions(data, [...scope, ...prerequisites.keys()], now);
  const byId = new Map(candidates.map(q => [q.id, q]));
  const events = data.events.filter(e => byId.has(e.questionId));
  const latest = latestAnswers(events);
  const exposed = new Set(events.map(e => e.questionId));
  const methods = latestAnswers(events, e => methodKey(byId.get(e.questionId)!));
  const used = new Set(completed.flatMap(p => p.ids));
  const retried = new Set(completed.filter(p => p.kind === 'retest').flatMap(p => p.ids));
  const ready = (q: Question) => !(prerequisites.get(q.nodeId)?.length);
  const direct = candidates.filter(q => scope.has(q.nodeId) && ready(q));
  const localToday = localDay(new Date(now));
  const revisit = direct.filter(q => {
    const last = latest.get(q.id);
    return last?.localDay === localToday && weak(last) && !retried.has(q.id);
  });
  const fresh = (q: Question) => !used.has(q.id) && latest.get(q.id)?.localDay !== localToday;
  const practicePool = candidates.filter(q => ready(q) && fresh(q));
  const examWeights = new Map(data.nodes.map(n => [n.id, n.examWeight]));
  const rank = (q: Question) => {
    const evidence = methods.get(methodKey(q));
    if (!scope.has(q.nodeId)) return 9;
    const difficulty = Math.max(0, Math.min(5, q.difficulty));
    if (plan.goal === 'weakness') return (weak(evidence) ? 6 : evidence ? 0 : 3) + difficulty / 5;
    if (plan.goal === 'consolidate') return (weak(evidence) ? 5 : evidence ? 1 : 3) - difficulty / 5;
    return weak(evidence) ? (completed.length ? 8 : 5) : evidence ? 0 : 6;
  };
  const take = (kind: SprintPhase['kind'], questions: Question[], budget: number, cap = Infinity) => {
    const phase: SprintPhase = {kind, ids: [], seconds: 0};
    const covered = new Set<string>();
    const ordered = [...questions].sort((a, b) => rank(b) - rank(a) ||
      (examWeights.get(b.nodeId) ?? 0) - (examWeights.get(a.nodeId) ?? 0) || estimate(a) - estimate(b));
    for (const diverse of [true, false]) {
      for (const question of ordered) {
        const cost = estimate(question);
        const key = methodKey(question);
        if (phase.ids.length >= cap || phase.ids.includes(question.id) ||
            (kind !== 'retest' && used.has(question.id)) ||
            (diverse && covered.has(key)) || phase.seconds + cost > budget) continue;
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
    !exposed.has(q.id) && holdForPractice.get(methodKey(q)) !== q.id);
  const diagnosticPool = direct.filter(q => !methods.has(methodKey(q)) && !exposed.has(q.id));
  const reservedForCheck = checkPool.length > 1 || plan.goal === 'check' || !practicePool.length;
  const checkCap = plan.goal === 'check' ? 10 : Math.min(10, Math.ceil(checkPool.length * .4));
  const check = take('check', reservedForCheck ? checkPool : [], available * (plan.goal === 'check' ? .65 : .24), checkCap);
  const afterCheck = available - check.seconds;
  const diagnose = take('diagnose', completed.length ? [] : diagnosticPool, Math.min(480, afterCheck * .28), 6);
  const retest = take('retest', revisit.filter(q => !used.has(q.id) || completed.some(p => p.ids.includes(q.id))),
    Math.min(720, (afterCheck - diagnose.seconds) * (practicePool.some(q => !used.has(q.id)) ? .28 : 1)), 8);
  const phases = [diagnose];
  let budget = afterCheck - diagnose.seconds - retest.seconds;
  while (budget >= 15) {
    const phase = take('practice', practicePool, Math.min(900, budget), 8);
    if (!phase.ids.length) break;
    phases.push(phase);
    budget -= phase.seconds;
  }
  // One same-day retest can revisit a question from an earlier group.
  return [...phases, retest, check].filter(phase => phase.ids.length);
}

export function replanExamSprint(data: StudyData, sprint: ExamSprint, secondsLeft: number, now: number) {
  const completed = sprint.phases.slice(0, sprint.phase + 1);
  if (!sprint.adaptive || completed.at(-1)?.kind === 'check') return sprint.phases;
  const mastery = computeMastery(data.nodes, data.events, policyFor(data));
  const nodes = new Map(data.nodes.map(n => [n.id, n]));
  const prerequisites = new Map<string, string[]>();
  function visit(id: string) {
    if (prerequisites.has(id)) return;
    const node = nodes.get(id);
    const missing = node ? dependencyLinks(node).filter(link => {
      const before = nodes.get(link.nodeId);
      return link.kind === 'requires' && link.weight >= .8 && (!before || (nodeMastery(before, mastery) ?? 0) < .45);
    }).map(link => link.nodeId) : [];
    prerequisites.set(id, missing);
    missing.forEach(visit);
  }
  sprint.scope.forEach(visit);
  return [...completed, ...adaptivePhases(data, sprint, completed, secondsLeft, now, prerequisites)];
}
