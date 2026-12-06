'use client';

import { ArrowLeft, Timer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildLastLook, LAST_LOOK_TIMES } from '@/lib/exam-sprint';
import { formatNumber, tr } from '@/lib/i18n';
import type { Exam, Subject } from '@/lib/model';
import { subjectLabel } from '@/lib/presentation';
import MathText from './math-text';
import { useReview } from './review-context';

const t = (key: string) => tr('dashboard:sprint.' + key);

export default function LastLook({ examTitle, subject, scope, initialMinutes, sprintId, completed, exam }: {
  examTitle: string;
  subject: Subject;
  scope: string[];
  initialMinutes: number;
  sprintId?: string;
  completed?: boolean;
  exam?: Exam;
}) {
  const { data, navigate } = useReview();
  useTranslation();
  const [minutes, setMinutes] = useState(initialMinutes);
  const cards = useMemo(() => buildLastLook(data, scope, minutes, Date.now(), exam), [data, scope, minutes, exam]);
  const titles = useMemo(() => new Map(data.nodes.map(n => [n.id, n.title])), [data.nodes]);
  return (
    <section className="learning-frame sprint-desk last-look">
      <button className="quiet sprint-desk-back" onClick={() => sprintId ? navigate('sprint', sprintId) : navigate('home')}>
        <ArrowLeft size={17} />{t(sprintId ? completed ? 'summary' : 'resumeTitle' : 'home')}
      </button>
      <header className="sprint-masthead">
        <div>
          <div className="sprint-kicker"><Timer size={18} aria-hidden="true" />{t('lastLook')}</div>
          <h1>{examTitle}</h1>
          <p>{subjectLabel(subject)}</p>
        </div>
        <div className="sprint-times last-look-times" role="group" aria-label={t('available')}>
          {LAST_LOOK_TIMES.map(n => <button type="button" key={n} aria-pressed={n === minutes} onClick={() => setMinutes(n)}>
            {formatNumber(n)} {t('minuteUnit')}
          </button>)}
        </div>
      </header>
      {cards.length ? (
        <ol className="last-look-list">
          {cards.map(card => <li key={card.id}>
            <span className="sprint-kicker">{t('lastLook.' + card.kind)}</span>
            <div>
              <h2>{titles.get(card.nodeId) ?? t('scope')}</h2>
              {card.prompt && <p><MathText>{card.prompt}</MathText></p>}
              <div className="last-look-note"><MathText>{card.text}</MathText></div>
            </div>
          </li>)}
        </ol>
      ) : <p role="status">{t('lastLook.empty')}</p>}
    </section>
  );
}
