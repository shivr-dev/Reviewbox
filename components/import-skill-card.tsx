'use client';
import {tr} from '@/lib/i18n';
import { Copy, Check, Download } from 'lucide-react';
import { useState } from 'react';
import ScientificAuthoring from './scientific-authoring';
import { IMPORT_SKILL, IMPORT_SKILL_VERSION } from '@/lib/import-skill';
import { download } from '@/lib/importer';
import { useReview } from './review-context';
export default function ImportSkillCard({expanded = false, onImport}: {expanded?: boolean; onImport?: () => void} = {}) {
  const [copied, setCopied] = useState(false);
  const { notify } = useReview();
  const downloadSchema=async()=>{
    const {advancedImportSchema}=await import('@/lib/advanced-import-skill');
    download('reviewbox-learning-pack.schema.json',new Blob([JSON.stringify(advancedImportSchema(),null,2)],{type:'application/schema+json'}));
  };
  const downloads=<>
    <button type="button" className="secondary" onClick={()=>download(
      `Reviewbox-Import-Skill-${IMPORT_SKILL_VERSION}.md`,new Blob([IMPORT_SKILL],{type:'text/markdown;charset=utf-8'}),
    )}>
      <Download size={16}/>{tr('library:下载完整 Skill')}
    </button>
    <button type="button" className="quiet" onClick={()=>void downloadSchema().catch(error=>notify(error.message))}>
      {tr('library:下载 JSON Schema')}
    </button>
  </>;
  const instructions = <textarea readOnly value={IMPORT_SKILL} rows={12} onFocus={event => event.target.select()}
    aria-label={tr('library:外部 AI 出题导入 Skill')} />;
  const copy = <button
        className={expanded ? 'primary' : 'secondary'}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(IMPORT_SKILL);
            setCopied(true);
            notify(tr("library:出题导入 Skill 已复制"));
            setTimeout(() => setCopied(false), 2500);
          } catch {
            notify(tr(expanded ? 'library:skillManualCopy' : 'library:剪贴板不可用，可展开说明后选择全文复制'));
          }
        }}
      >
        {copied ? <Check size={16} /> : <Copy size={16} />}{' '}
        {copied ? tr('library:已复制') : tr(expanded ? 'library:copySkillInstructions' : 'library:复制出题 Skill')}
      </button>;
  if (expanded) return <section className="rb-skill-page">
    <div className="rb-skill-actions">
      <p>{tr('library:skillWorkflow')}</p>
      <div className="button-row">{copy}{downloads}
        {onImport && <button className="secondary" type="button" onClick={onImport}>{tr('library:importSkillOutput')}</button>}
      </div>
    </div>
    <div className="rb-skill-instructions">{instructions}</div>
    <div className="rb-skill-science"><ScientificAuthoring /></div>
  </section>;
  return (
    <section className="panel import-skill-card">
      <div>
        <p className="eyebrow">BRING YOUR OWN QUESTIONS</p>
        <h2>{tr('library:让外部 AI 按你的方式出题')}<small className="settings-caption">Skill {IMPORT_SKILL_VERSION}</small></h2>
        <p className="muted">{tr('library:复制 Skill 给 AI，再把它输出的完整学习包粘贴到「资料库 → 智能导入」。')}</p>
      </div>
      <div className="button-row">{copy}{downloads}</div>
      <ScientificAuthoring/>
      <details>
        <summary>{tr("library:查看完整说明")}</summary>
        {instructions}
      </details>
    </section>
  );
}
