import type { AnswerEvent, Question } from './model';
import type { SprintPhase } from './exam-sprint';

export type SprintIntervention = 'probe' | 'teach' | 'verify';
export const independentResponse = (event: AnswerEvent) =>
  !event.voidedBy && !event.usedHint && !event.hintLevel && !event.learningEvidence?.suspect &&
  !event.learningEvidence?.timedOut && !!event.answer?.trim() && Number.isFinite(event.score) &&
  (event.learningEvidence?.assessment === 'objective' || event.learningEvidence?.assessment === 'rubric');

// Isolated probes distinguish a plausible obstacle from errors made on mixed tasks.
export function nextIntervention(
  history: { phase: SprintPhase; event?: AnswerEvent }[],
): SprintIntervention | undefined {
  if (history.some(({phase}) => phase.intervention === 'verify')) return;
  const teaching = history.filter(({phase}) => phase.intervention === 'teach');
  if (teaching.some(({event}) => event && !event.voidedBy && !!event.answer?.trim())) return 'verify';
  if (teaching.length >= 2) return;
  const completed = history.filter(({event}) => event && independentResponse(event));
  if (completed.some(({event}) => event!.score >= .85)) return;
  const misses = completed.filter(({event}) => event!.score < .6);
  if (misses.length >= 2 || misses.some(({event}) => event!.predictedConfidence === 'sure')) return 'teach';
  if (history.length < 2) return 'probe';
}

export function interventionResults(
  phases: SprintPhase[],
  questions: Map<string, Question>,
  answers: Map<string, AnswerEvent>,
) {
  const measures = new Map<string, {id:string; nodeId:string; attribute:string;
    result:'pending'|'passed'|'needsWork'|'probePassed'|'probeMissed'}>();
  for (const phase of phases) {
    if (phase.intervention !== 'verify' && phase.intervention !== 'probe') continue;
    const id = phase.ids[0];
    const question = questions.get(id);
    const event = answers.get(id);
    if (!question || !phase.investigation) continue;
    const passed = event && independentResponse(event) && event.score >= .85;
    const measured = event && independentResponse(event);
    if (!measured && phase.intervention === 'probe') continue;
    measures.set(JSON.stringify([question.nodeId, phase.investigation]), {
      id, nodeId:question.nodeId, attribute:phase.investigation,
      result: !measured ? 'pending' : phase.intervention === 'probe'
        ? passed ? 'probePassed' : 'probeMissed' : passed ? 'passed' : 'needsWork',
    });
  }
  return [...measures.values()];
}
