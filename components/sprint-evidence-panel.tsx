'use client';

import { ArrowRight } from 'lucide-react';
import { formatNumber, tr } from '@/lib/i18n';
import { sprintSummary, type ExamSprint } from '@/lib/exam-sprint';
import { delayedSprintId, isIndependentAssessment, sprintEvaluation, sprintRetentionQuestions } from '@/lib/sprint-evidence';
import { interventionResults } from '@/lib/learning-interventions';
import { transferEvidence, transferLevels } from '@/lib/transfer-evidence';
import { ATTRIBUTE_NAMES } from '@/lib/learning-intelligence';
import type { AnswerEvent } from '@/lib/model';
import { useReview } from './review-context';

const t = (key: string, values?: Record<string, unknown>) => tr('dashboard:sprint.' + key, values);
const score = (events: AnswerEvent[]) => events.length
  ? formatNumber(events.reduce((sum, event) => sum + event.score, 0) / events.length, {
    style: 'percent', maximumFractionDigits: 0,
  }) : '—';

export default function SprintEvidencePanel({ sprint }: { sprint: ExamSprint }) {
  const { data, navigate } = useReview();
  const { matched, delayedMatched } = sprintEvaluation(data, sprint);
  const attempts = sprintSummary(data, sprint).answers;
  const independent = attempts.filter(e => isIndependentAssessment(e) &&
    e.learningEvidence?.sprintAssessment !== 'baseline');
  const assisted = attempts.filter(e => e.usedHint || e.hintLevel);
  const questions = new Map([...data.questions, ...(data.practiceVariants ?? [])].map(q => [q.id, q]));
  const attemptIds = new Set(attempts.filter(e => e.learningEvidence?.sprintAssessment !== 'baseline').map(e => e.id));
  const evidence = transferEvidence(data);
  const start = Date.parse(sprint.startedAt);
  const counter = (level: typeof transferLevels[number]) => evidence.filter(row =>
    row.level === level && (attemptIds.has(row.event.id) ||
      (level === 'exam' && sprint.scope.includes(row.event.nodeId) &&
        Date.parse(row.event.occurredAt) >= start && Date.parse(row.event.occurredAt) <= start + 7 * 86_400_000))).length;
  const results = interventionResults(sprint.phases, questions, new Map(attempts.map(e => [e.questionId, e])));
  const delayed = sprintRetentionQuestions(data, sprint);
  const delayedDone = data.jobs?.some(job=>job.id === 'assessment:' + delayedSprintId(sprint) && job.status === 'complete');
  return (
    <section className="check-in-subsection sprint-evidence">
      <h2>{t('evaluation.title')}</h2>
      <dl className="sprint-metrics">
        <div><dt>{t('phase.baseline')}</dt><dd>{score(matched.map(row => row.before!))}</dd></div>
        <div><dt>{t('evaluation.assistedScore')}</dt><dd>{score(assisted)}</dd></div>
        <div><dt>{t('phase.check')}</dt><dd>{score(matched.map(row => row.after!))}</dd></div>
        <div><dt>{t('evaluation.delayed')}</dt><dd>{score(delayedMatched.map(row => row.delayed!))}</dd></div>
      </dl>
      <p>{matched.length ? t('evaluation.matched', {count:matched.length, delayed:delayedMatched.length}) : t('evaluation.insufficient')}</p>
      {!!delayedMatched.length && delayedMatched.length !== matched.length &&
        <p>{t('evaluation.delayedComparison', {score:score(delayedMatched.map(row => row.after!))})}</p>}
      <p>{t('evaluation.signals', {assisted:assisted.length, independent:independent.length, transfer:counter('variant') + counter('combined')})}</p>
      <h3>{t('transfer.title')}</h3>
      <dl className="sprint-metrics">{transferLevels.map((level, index) => <div key={level}>
        <dt>L{index + 1} · {t('transfer.' + level)}</dt><dd>{formatNumber(counter(level))}</dd>
      </div>)}</dl>
      {!!results.length && <ul>{results.map(result => <li key={result.id}>
        {data.nodes.find(node => node.id === result.nodeId)?.title} · {tr('study:' + ATTRIBUTE_NAMES[result.attribute], {defaultValue:ATTRIBUTE_NAMES[result.attribute]})} · {t('intervention.' + result.result)}
      </li>)}</ul>}
      {!delayedDone && delayed.length > delayedMatched.length && <div className="learning-actions">
        <button type="button" className="secondary" onClick={() => navigate('sprint', sprint.id, 'retention')}>
          {t('evaluation.delayed')} <ArrowRight size={16} />
        </button>
      </div>}
    </section>
  );
}
