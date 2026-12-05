import { independentResponse } from './learning-interventions';
import { distinctSprintQuestion, sprintQuestionKeys } from './sprint-evidence';
import type { AnswerEvent, StudyData } from './model';

export const transferLevels = ['understood', 'application', 'variant', 'combined', 'exam'] as const;
export type TransferLevel = typeof transferLevels[number];

export function transferEvidence(data: StudyData, now = Date.now()) {
  const questions = new Map([...(data.historicalQuestions ?? []),
    ...data.questions, ...(data.practiceVariants ?? [])].filter(q => q.reviewStatus !== 'paused').map(q => [q.id, q]));
  const runs = new Set((data.jobs ?? []).filter(j => j.kind === 'exam-run' && j.status === 'complete' && j.graded)
    .map(j => j.id as string));
  const events = data.events.filter(e => !e.voidedBy && Date.parse(e.occurredAt) <= now && questions.has(e.questionId))
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  const seen = new Set<string>();
  const exposure = new Set<string>();
  const applied = new Map<string, AnswerEvent[]>();
  const rows: { level: TransferLevel; event: AnswerEvent }[] = [];
  for (const event of events) {
    const q = questions.get(event.questionId)!;
    const independent = independentResponse(event) && event.score >= .85;
    const keys = sprintQuestionKeys(q);
    const unfamiliar = !seen.has(q.id) && !keys.some(key => exposure.has(key));
    if (independent) {
      const methods = new Set<string>();
      const covered = new Set<string>();
      for (const concept of q.conceptIds ?? []) {
        for (const prior of applied.get(concept) ?? []) {
          const other = questions.get(prior.questionId)!;
          if (distinctSprintQuestion(q, other)) {
            methods.add(JSON.stringify([prior.nodeId, prior.skillId]));
            covered.add(concept);
          }
        }
      }
      const timed = event.learningEvidence?.pressure || runs.has(event.sessionId);
      const source = q.transferFrom && questions.get(q.transferFrom);
      const verifiedTransfer = q.verified && source && seen.has(source.id) && distinctSprintQuestion(q, source);
      const combined = q.verified && covered.size >= 2 && methods.size >= 2;
      const level = unfamiliar && timed && ['test', 'rubric'].includes(event.source) ? 'exam'
        : unfamiliar && combined ? 'combined' : unfamiliar && verifiedTransfer ? 'variant' : 'application';
      rows.push({level, event});
      for (const concept of q.conceptIds ?? []) {
        const list = applied.get(concept) ?? [];
        if (!list.some(e => e.nodeId === event.nodeId && e.skillId === event.skillId)) list.push(event);
        applied.set(concept, list);
      }
    } else if (event.outcome === 'correct' && event.score >= .85 && !event.learningEvidence?.timedOut) {
      rows.push({level:'understood', event});
    }
    seen.add(q.id);
    keys.forEach(key => exposure.add(key));
  }
  return rows;
}
