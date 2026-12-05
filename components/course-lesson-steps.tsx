import { useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Check, X } from 'lucide-react';
import { tr } from '@/lib/i18n';
import type { CourseContent } from '@/lib/course-model';
import type { Question } from '@/lib/model';
import MathText from './math-text';

type LessonStep = {
  id: string;
  title: string;
  label?: string;
  body?: ReactNode;
  question?: Question;
};

export function courseLessonSteps(content: CourseContent, checks: Question[]): LessonStep[] {
  const checkStep = (question: Question): LessonStep => ({
    id: question.id,
    title: question.prompt,
    label: tr('study:理解检验'),
    question,
  });
  const steps: LessonStep[] = [{
    id: 'overview',
    title: content.title,
    body: <>
      {content.objectives.length > 0 && <section className="guided-course-objectives">
        <h2>{tr('study:学习目标')}</h2>
        <ul>{content.objectives.map((objective, index) =>
          <li key={index}><MathText>{objective}</MathText></li>)}</ul>
      </section>}
      {content.uncertainties.length > 0 && <details className="guided-course-note">
        <summary>{tr('study:需要核对的教材信息')}</summary>
        {content.uncertainties.map((item, index) => <p key={index}><MathText>{item}</MathText></p>)}
      </details>}
    </>,
  }];
  content.concepts.forEach((concept, index) => {
    steps.push({
      id: 'concept-' + index,
      title: concept.title,
      label: tr('study:navi.mode.concept'),
      body: <>
        <div className="guided-course-prose"><MathText>{concept.explanation}</MathText></div>
        <section className="guided-course-principle">
          <h2>{tr('study:理解其原理')}</h2>
          <MathText>{concept.why}</MathText>
        </section>
        <details className="guided-course-note">
          <summary>{tr('study:辨析易错理解：')}<MathText>{concept.misconception}</MathText></summary>
          <p><MathText>{concept.correction}</MathText></p>
        </details>
      </>,
    }, {
      id: 'example-' + index,
      title: concept.example.prompt,
      label: tr('study:例题分析'),
      body: <details className="guided-course-note">
        <summary>{tr('study:展开完整分析过程')}</summary>
        <ol className="guided-course-sequence">
          {concept.example.steps.map((item, itemIndex) => <li key={itemIndex}><MathText>{item}</MathText></li>)}
        </ol>
        <p><strong>{tr('study:结论')}</strong><br /><MathText>{concept.example.answer}</MathText></p>
      </details>,
    });
    if (checks[index]) steps.push(checkStep(checks[index]));
  });
  if (content.comparison.rows.length) steps.push({
    id: 'comparison',
    title: content.comparison.title,
    body: <div className="course-table-scroll" tabIndex={0} role="region" aria-label={content.comparison.title}>
      <table>
        <thead><tr>{content.comparison.columns.map((column, index) =>
          <th scope="col" key={index}><MathText>{column}</MathText></th>)}</tr></thead>
        <tbody>{content.comparison.rows.map((row, index) => <tr key={index}>
          {row.map((cell, cellIndex) => <td key={cellIndex}><MathText>{cell}</MathText></td>)}
        </tr>)}</tbody>
      </table>
    </div>,
  });
  content.process.steps.forEach((step, index) => steps.push({
    id: 'process-' + index,
    title: step.title,
    label: content.process.title,
    body: <div className="guided-course-prose"><MathText>{step.explanation}</MathText></div>,
  }));
  steps.push(...checks.slice(content.concepts.length).map(checkStep));
  if (content.recall.length) steps.push({
    id: 'recall',
    title: tr('study:闭卷回顾'),
    body: <ol className="guided-course-sequence">
      {content.recall.map((prompt, index) => <li key={index}><MathText>{prompt}</MathText></li>)}
    </ol>,
  });
  return steps;
}

export function CourseCheckpoint({
  question, passed, locked, footer, onCheck, onContinue, continueLabel,
}: {
  question: Question;
  passed: boolean;
  locked: boolean;
  footer: HTMLElement | null;
  onCheck: (question: Question, answer: string, shownAt: number) => Promise<void>;
  onContinue: () => void;
  continueLabel: string;
}) {
  const [answer, setAnswer] = useState('');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const shown = useRef(Date.now());
  const first = useRef<HTMLButtonElement>(null);
  const correct = passed || (checked && answer === question.answer);
  const reveal = checked || passed;

  async function submit() {
    setBusy(true);
    setError('');
    try {
      await onCheck(question, answer, shown.current);
      setChecked(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tr('study:保存未完成，请保留页面并重试。'));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div className="guided-course-options" role="group" aria-label={tr('study:理解检验')}>
      {question.options?.map((option, index) => {
        const result = reveal && option === question.answer ? 'correct'
          : reveal && answer === option ? 'review' : undefined;
        return <button type="button" key={index} ref={index === 0 ? first : undefined} data-guided-option
          aria-pressed={answer === option} data-result={result} disabled={locked || busy || reveal}
          onClick={() => setAnswer(option)}>
          <span className="guided-course-option-key" aria-hidden="true">{String.fromCharCode(65 + index)}</span>
          <MathText>{option}</MathText>
          {result === 'correct' && <Check size={18} className="guided-course-option-result" aria-label={tr('study:正确')} />}
          {result === 'review' && <X size={18} className="guided-course-option-result" aria-label={tr('study:答错')} />}
        </button>;
      })}
    </div>
    {reveal && <div className="guided-course-explanation" role="status">
      <strong>{tr(correct ? 'study:理解检验已通过' : 'study:请根据解析重新检查推理。')}</strong>
      <MathText>{question.explanation}</MathText>
    </div>}
    {error && <p className="guided-status" role="alert">{error}</p>}
    {footer && createPortal(
      correct ? <button type="button" className="primary" disabled={locked} onClick={onContinue}>
        {continueLabel}<ArrowRight size={16} />
      </button> : checked ? <button type="button" className="primary" disabled={locked} onClick={() => {
        setAnswer('');
        setChecked(false);
        shown.current = Date.now();
        requestAnimationFrame(() => first.current?.focus());
      }}>{tr('study:重新作答')}</button>
        : <button type="button" className="primary" disabled={locked || busy || !answer} onClick={() => void submit()}>
          {busy ? tr('study:正在保存') : tr('study:检查答案')}
        </button>,
      footer,
    )}
  </>;
}
