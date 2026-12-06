'use client';

import { SUBJECTS, type Pack } from '@/lib/model';
import { createLearningEligibility, subjectCurriculum, type PackPlacement } from '@/lib/learning-eligibility';
import { useReview } from './review-context';
import { curriculumText as t } from './curriculum-workspace';
import { tr } from '@/lib/i18n';
import { subjectLabel } from '@/lib/presentation';

export default function ImportPlacementFields({ manifest, nodeIds, value, onChange }: {
  manifest: Pick<Pack['manifest'], 'subject' | 'curriculumSuggestion'>;
  nodeIds: string[];
  value?: PackPlacement;
  onChange: (value: PackPlacement) => void;
}) {
  const { data } = useReview();
  const declared = SUBJECTS.find(s => s.id === manifest.subject)?.id;
  const subject = declared ?? value?.subject;
  const subjectPicker = !declared && <label>{tr('common:学科')}<select value={subject??''} onChange={e=>{
    const selected=SUBJECTS.find(s=>s.id===e.target.value)?.id;
    if(selected)onChange({subject:selected});
  }}>
    <option value="" disabled>—</option>
    {SUBJECTS.map(s=><option key={s.id} value={s.id}>{subjectLabel(s.id)}</option>)}
  </select></label>;
  if (!subject) return <fieldset className="import-placement"><legend>{t('importScope')}</legend><div className="import-placement-fields">{subjectPicker}</div></fieldset>;
  const config = subjectCurriculum(data, subject);
  const placement = value?.subject === subject ? value : { subject };
  const suggestion = manifest.curriculumSuggestion;
  const eligibility = createLearningEligibility(data, {mode:'practice'});
  const containsArchived = data.nodes.some(n=>nodeIds.includes(n.id)&&eligibility.state(n).lifecycle==='archived');
  const exams=data.exams.filter(e=>e.subject===subject&&e.scheduleStatus!=='cancelled');
  return <fieldset className="import-placement">
    <legend>{t('importScope')}</legend>
    {suggestion && <p>{[suggestion.year,suggestion.term,suggestion.phase,suggestion.examTitle,
      suggestion.containsHistory && t('historicalContent')].filter(Boolean).join(' · ')}</p>}
    {containsArchived && <p>{t('archivedInPack')}</p>}
    <div className="import-placement-fields">
      {subjectPicker}
      {!!config?.phases.length && <label>{t('phase')}<select value={placement.phaseId??''} onChange={e=>
        onChange({...placement,phaseId:e.target.value||undefined})}>
        <option value="">{t('unassigned')}</option>
        {config.phases.map(p=><option value={p.id} key={p.id}>{p.year} · {p.term} · {p.title}</option>)}
      </select></label>}
      {!!exams.length&&<label>{t('linkExam')}<select value={placement.examId??''} onChange={e=>
        onChange({...placement,examId:e.target.value||undefined})}>
        <option value="">—</option>
        {exams.map(e=><option value={e.id} key={e.id}>{e.title}</option>)}
      </select></label>}
      <label><input type="checkbox" checked={placement.containsHistory??false} onChange={e=>
        onChange({...placement,containsHistory:e.target.checked})}/>{t('historicalContent')}</label>
    </div>
  </fieldset>;
}
