import { validResult } from './exam-outcomes';
import { sprintJobs, type SprintGoal } from './exam-sprint';
import { sprintEvaluation } from './sprint-evidence';
import type { Exam, StudyData } from './model';

export function examStrategyEvidence(data: StudyData, subject: Exam['subject'], now = Date.now()) {
  const groups = new Map<SprintGoal, {
    goal: SprintGoal; count: number; paired: number; retained: number; gain: number;
    delayedGain: number; exams: {exam: Exam; score: number; gain: number}[];
  }>();
  const sprints = sprintJobs(data).filter(s => s.status === 'complete' && s.subject === subject && s.endedAt);
  for (const exam of data.exams) {
    if (exam.subject !== subject || !validResult(exam.result)) continue;
    const end = new Date(exam.date + 'T00:00:00');
    const deadline = end.setDate(end.getDate() + 1);
    if (!Number.isFinite(deadline) || deadline > now) continue;
    const candidates = sprints.filter(s => s.examId === exam.id && Date.parse(s.endedAt!) < deadline &&
      s.scope.some(id => !exam.scope.length || exam.scope.includes(id)))
      .map(sprint => {
        const result = sprintEvaluation(data, sprint, deadline);
        const contains = ({pair}: {pair:{nodeId:string}}) => !exam.scope.length || exam.scope.includes(pair.nodeId);
        return {sprint, matched:result.matched.filter(contains), delayedMatched:result.delayedMatched.filter(contains)};
      })
      .filter(row => row.matched.length)
      .sort((a,b) => b.matched.length - a.matched.length || b.sprint.endedAt!.localeCompare(a.sprint.endedAt!));
    const best = candidates[0];
    // An exam score cannot distinguish strategies when several strategies were used.
    if (!best || new Set(sprints.filter(s => s.examId === exam.id && Date.parse(s.endedAt!) < deadline).map(s => s.goal)).size > 1)
      continue;
    const group = groups.get(best.sprint.goal) ?? {goal:best.sprint.goal, count:0, paired:0, retained:0,
      gain:0, delayedGain:0, exams:[]};
    const gain = best.matched.reduce((sum,row) => sum + row.after!.score - row.before!.score, 0) / best.matched.length;
    group.count++;
    group.paired += best.matched.length;
    group.retained += best.delayedMatched.length;
    group.gain += gain;
    group.delayedGain += best.delayedMatched.reduce((sum,row) => sum + row.delayed!.score - row.before!.score, 0);
    group.exams.push({exam, score:exam.result.score / exam.result.maxScore, gain});
    groups.set(group.goal, group);
  }
  return [...groups.values()].map(group => ({...group,
    gain:group.gain / group.count, delayedGain:group.retained ? group.delayedGain / group.retained : null,
    exams:group.exams.sort((a,b) => b.exam.date.localeCompare(a.exam.date)),
  })).sort((a,b) => b.count - a.count);
}

export function examStrategySuggestion(data: StudyData, subject: Exam['subject'], now = Date.now()) {
  const repeated = examStrategyEvidence(data, subject, now).filter(row => row.count >= 2 && row.paired >= 3);
  if (repeated.length < 2) return;
  const ranked = repeated.sort((a,b) => b.gain - a.gain);
  const best = ranked[0];
  if (best.gain >= .05 && best.gain - ranked[1].gain >= .05 && best.exams.every(row => row.gain >= 0)) return best.goal;
}
