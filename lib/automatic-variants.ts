import { createLearningEligibility, eligibleQuestions } from './learning-eligibility';
import { reusable } from './learning-intelligence';
import { distinctSprintQuestion } from './sprint-evidence';
import type { AnswerEvent, Node, Question, QueueItem, Skill, StudyData } from './model';

const DAY = 86_400_000;
export const autoVariantPrefix = 'navi-variant:';
export const isAutomaticVariant = (q: Pick<Question, 'id' | 'transferFrom' | 'verified'>) =>
  q.id.startsWith(autoVariantPrefix) && !!q.transferFrom && q.verified === true;
export type VariantTarget = { node: Node; skill: Skill; source: Question; evidence: AnswerEvent };
type VariantLedger = {
  id: string;
  kind: 'navi-variant-job';
  eventId: string;
  attempt: number;
  eligibleAt: number;
};

export const variantJobId = (nodeId: string) => 'navi-variant-job:' + nodeId;

function practiceSources(data: StudyData, now: number) {
  const lessonPrefixes = (data.jobs ?? []).filter(j => j.kind === 'course')
    .flatMap(j => (j.sections ?? []).filter((s: any) => s.content)
      .map((s: any) => 'lesson-q:' + s.id + ':' + s.revision + ':practice:'));
  return eligibleQuestions(data, data.questions, {mode:'variant', now}).filter(q => !q.examTask && !q.advanced &&
    (reusable(q, now) || (q.tags.includes('course-content') && q.verified &&
      lessonPrefixes.some(prefix => q.id.startsWith(prefix)) &&
      reusable({ ...q, tags: q.tags.filter(t => t !== 'course-content') }, now))));
}

function availableVariants(data: StudyData, now: number) {
  if (!data.practiceVariants?.length) return [];
  const seen = new Set(data.events.filter(e => !e.voidedBy).map(e => e.questionId));
  const sources = new Set(practiceSources(data, now).map(q => q.id));
  const resolved = new Map<string, number>();
  for (const e of data.events) {
    if (!e.voidedBy && independentlyCorrect(e)) {
      const key = JSON.stringify([e.nodeId, e.skillId]);
      resolved.set(key, Math.max(resolved.get(key) ?? 0, Date.parse(e.occurredAt) || 0));
    }
  }
  return eligibleQuestions(data, data.practiceVariants, {mode:'variant', now}).filter(q => q.verified && q.transferFrom && sources.has(q.transferFrom) &&
    !seen.has(q.id) && reusable(q, now) &&
    (resolved.get(JSON.stringify([q.nodeId, q.skillId])) ?? 0) <= Date.parse(q.verification?.at ?? ''));
}

const independentlyCorrect = (e: AnswerEvent) => e.outcome === 'correct' && e.score >= .85 &&
  !e.usedHint && !e.hintLevel && !e.learningEvidence?.suspect && !e.learningEvidence?.timedOut;

export function nextVariantTarget(data: StudyData, now = Date.now(), onlyNode?: string): VariantTarget | undefined {
  if ((data.practiceVariants ?? []).filter(q => Date.parse(q.verification?.at ?? '') > now - DAY).length >= 3) return;
  const eligibility = createLearningEligibility(data, {mode:'variant', now});
  const nodes = new Map(data.nodes.filter(n => eligibility.node(n).allowed).map(n => [n.id, n]));
  const questions = new Map([...(data.historicalQuestions ?? []), ...data.questions].map(q => [q.id, q]));
  const pending = new Set(availableVariants(data, now).map(q => q.nodeId));
  const lastGenerated = new Map<string, number>();
  for (const q of data.practiceVariants ?? []) {
    const time = Date.parse(q.verification?.at ?? '');
    if (Number.isFinite(time)) lastGenerated.set(q.nodeId, Math.max(lastGenerated.get(q.nodeId) ?? 0, time));
  }
  const jobs = new Map<string, VariantLedger>((data.jobs ?? [])
    .filter((j): j is VariantLedger => j.kind === 'navi-variant-job').map(j => [j.id, j]));
  const active = new Map<string, AnswerEvent[]>();
  const mastered = new Set<string>();
  const recent = data.events.filter(e => {
    const time = Date.parse(e.occurredAt);
    return !e.voidedBy && !e.learningEvidence?.timedOut &&
      time <= now && time > now - 14 * DAY && time > (lastGenerated.get(e.nodeId) ?? 0);
  }).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  for (const e of recent) {
    const key = JSON.stringify([e.nodeId, e.skillId]);
    if (independentlyCorrect(e)) mastered.add(key);
    if (pending.has(e.nodeId) || mastered.has(key) ||
        !(e.outcome === 'wrong' || (e.source !== 'self' && e.score < .6))) continue;
    const list = active.get(e.nodeId) ?? [];
    list.push(e);
    active.set(e.nodeId, list);
  }
  for (const [nodeId, misses] of active) {
    if (onlyNode && onlyNode !== nodeId) continue;
    const evidence = misses[0];
    const node = nodes.get(nodeId);
    const skill = node?.skills.find(s => s.id === evidence.skillId);
    if (!node || !skill) continue;
    const job = jobs.get(variantJobId(nodeId));
    if (job && (job.eligibleAt > now || (job.eventId === evidence.id && job.attempt >= 2))) continue;
    const newest = questions.get(evidence.questionId);
    const distinct = misses.some(e => {
      if (e.questionId === evidence.questionId) return false;
      const original = questions.get(e.questionId);
      return !newest || !original || distinctSprintQuestion(newest, original);
    });
    if (!distinct && new Set(misses.map(e => e.sessionId)).size < 3) continue;
    const pool = practiceSources(data, now).filter(q => q.nodeId === nodeId && q.skillId === skill.id &&
      q.subject === node.subject && q.prompt.trim() && q.answer.trim());
    // Protected questions can provide a score, never a prompt to the authoring service.
    const source = pool.find(q => q.id === evidence.questionId) ?? pool[0];
    if (source) return { node, skill, source, evidence };
  }
}

export function weaveAutomaticVariants(
  data: StudyData,
  items: QueueItem[],
  options: { now?: number; max?: number; seconds?: number; estimate?: (q: Question) => number;
    allowed?: (q: Question) => boolean } = {},
): QueueItem[] {
  if (data.settings.assistantAi === false || !items.length ||
      items.some(item => item.remediationId || item.verificationOf || item.question.examTask)) return items;
  const selected = new Map<string, Question>();
  let remaining = options.seconds ?? Infinity;
  const limit = options.max ?? Math.min(2, Math.ceil(items.length / 5));
  for (const q of availableVariants(data, options.now ?? Date.now())
    .sort((a,b) => (b.verification?.at ?? '').localeCompare(a.verification?.at ?? ''))) {
    if (selected.size >= limit) break;
    const cost = options.estimate?.(q) ?? 0;
    if (cost > remaining || selected.has(q.nodeId) || options.allowed?.(q) === false ||
        items.some(item => item.question.id === q.id) ||
        !items.some(item => item.question.nodeId === q.nodeId && item.question.skillId === q.skillId)) continue;
    selected.set(q.nodeId, q);
    remaining -= cost;
  }
  if (!selected.size) return items;
  const inserted = new Set<string>();
  return items.flatMap((item, index) => {
    const { nodeId, skillId } = item.question;
    const q = selected.get(nodeId);
    if (!q || q.skillId !== skillId || inserted.has(nodeId)) return [item];
    // Keep the opening item familiar.
    if (index === 0 && items.slice(1).some(({question}) => question.nodeId === nodeId && question.skillId === skillId))
      return [item];
    inserted.add(nodeId);
    return [item, { question: q, reason: item.reason, priority: item.priority }];
  });
}
