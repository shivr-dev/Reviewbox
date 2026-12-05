'use client';

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { analyseExamAlignment, availableAlignmentPapers, emptyExamSources, examSourceKinds, examSourcesId, type ExamSources } from '@/lib/exam-alignment';
import { formatNumber, tr } from '@/lib/i18n';
import type { Exam } from '@/lib/model';
import { currentNamespace, put } from '@/lib/store';
import { useReview } from './review-context';

const t = (key: string, values?: Record<string, unknown>) => tr('dashboard:sprint.alignment.' + key, values);

export default function ExamAlignmentPanel({exam, onUseScope}: {exam: Exam; onUseScope: (ids: string[]) => void}) {
  useTranslation();
  const {data, refresh} = useReview();
  const id = examSourcesId(exam.id);
  const saved = data.jobs?.find(job => job.id === id && job.kind === 'exam-alignment');
  const [sources, setSources] = useState<ExamSources>(() => saved?.sources ?? emptyExamSources());
  const [packId, setPackId] = useState<string>(saved?.packId ?? '');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const result = useMemo(() => analyseExamAlignment(data, exam, saved?.sources ?? emptyExamSources(), saved?.packId),
    [data, exam, saved]);
  const materials = data.materials.filter(m => m.subject === exam.subject && m.text.trim());
  const papers = availableAlignmentPapers(data, exam.subject);
  const packs = data.packs.filter(p => p.questionIds?.length && (p.subject === exam.subject || p.subject === 'mixed'));
  const matchedScope = [...new Set(result.rows.map(row => row.node.id))]
    .filter(nodeId => !exam.scope.length || exam.scope.includes(nodeId));
  async function save() {
    const ns = currentNamespace();
    setBusy(true);
    setError(false);
    try {
      await put('job', {id, kind:'exam-alignment', examId:exam.id, sources, packId}, id, false, ns);
      if (ns !== currentNamespace()) return;
      await refresh();
      setEditing(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return <section className="check-in-subsection exam-alignment">
    <h2>{t('title')}</h2>
    {editing ? <form className="sprint-settings" onSubmit={event => { event.preventDefault(); void save(); }}>
      {examSourceKinds.map(kind => <fieldset className="sprint-fieldset" key={kind}>
        <legend>{t(kind)}</legend>
        {(materials.length > 0 || kind === 'paper' && papers.length > 0) &&
          <select aria-label={t('selectMaterial') + ' · ' + t(kind)} value={sources[kind].materialId}
          onChange={e => setSources({...sources,[kind]:{...sources[kind],materialId:e.target.value}})}>
          <option value="">{t('selectMaterial')}</option>
          {materials.map(material => <option key={material.id} value={material.id}>{material.name}</option>)}
          {kind === 'paper' && papers.map(paper => <option key={paper.id} value={paper.id}>{paper.title}</option>)}
        </select>}
        <textarea aria-label={t(kind)} placeholder={t('paste')} rows={3} maxLength={30000} value={sources[kind].text}
          onChange={e => setSources({...sources,[kind]:{...sources[kind],text:e.target.value}})} />
      </fieldset>)}
      {packs.length > 0 && <label>{t('bank')}
        <select value={packId} onChange={e => setPackId(e.target.value)}>
          <option value="">{t('allQuestions')}</option>
          {packs.map(pack => <option key={pack.id} value={pack.id}>{pack.title}</option>)}
        </select>
      </label>}
      <div className="learning-actions">
        <button className="secondary" disabled={busy}>{t('analyse')}</button>
        {!busy && <button type="button" className="quiet" onClick={() => setEditing(false)}>{tr('common:取消')}</button>}
      </div>
      {error && <p role="alert">{tr('dashboard:sprint.saveError')}</p>}
    </form> : <>
      {result.rows.length ? <>
        <ul className="sprint-coverage-list">{result.rows.map(row => <li key={row.id}>
          <span>{row.node.title}{row.method ? ' · ' + t('method.' + row.method) : ''}
            <small>{row.sources.map(kind => t(kind)).join(' · ')} · {row.example}</small></span>
          <strong>{row.count ? formatNumber(row.count) : t('gap')}</strong>
        </li>)}</ul>
        {matchedScope.length > 0 && <button type="button" className="secondary" onClick={() => onUseScope(matchedScope)}>
          {t('useScope')}
        </button>}
      </> : saved && <p>{t('noMatch')}</p>}
      {result.unmatched.length > 0 && <details className="learning-details"><summary>{t('unmatched')}</summary>
        <ul>{result.unmatched.map((row,index) => <li key={index}>{t(row.kind)} · {row.text}</li>)}</ul>
      </details>}
      <button type="button" className="quiet" onClick={() => setEditing(true)}>{t('edit')}</button>
    </>}
  </section>;
}
